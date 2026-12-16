import { randomUUID } from "node:crypto";
import { GeminiTtsProvider } from "@helpmytask/ai";
import {
  eq,
  generatedContents,
  getDb,
  mediaJobs,
  podcastAudioAssets,
  podcastScripts,
  usageRecords,
} from "@helpmytask/db";
import { deleteStoredObject, putStoredObjectBuffer } from "@helpmytask/storage";
import { inngest } from "../client";

interface ScriptSegment {
  id: string;
  speakerId: string;
  sectionTitle: string;
  timestampSec: number;
  text: string;
}

interface ScriptSpeaker {
  id: string;
  name: string;
  role: string;
  voiceId: string;
}

export const generatePodcastAudioFunction = inngest.createFunction(
  {
    id: "podcast-audio-generation",
    retries: 1,
    concurrency: { limit: 2, key: "event.data.workspaceId" },
    triggers: [{ event: "podcast/audio.requested" }],
    onFailure: async ({ event, error }) => {
      const data = event.data.event.data as {
        mediaJobId: string;
      };
      const db = getDb();
      await db
        .update(mediaJobs)
        .set({
          status: "failed",
          errorDetail: { message: error.message.slice(0, 500) },
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, data.mediaJobId));
    },
  },
  async ({ event, step }) => {
    const {
      podcastScriptId,
      mediaJobId,
      workspaceId,
      userId,
      speakingSpeed,
    } = event.data as {
      podcastScriptId: string;
      mediaJobId: string;
      workspaceId: string;
      userId: string;
      speakingSpeed: number;
    };

    const scriptRow = await step.run("load-saved-script", async () => {
      const db = getDb();
      const [row] = await db
        .select({
          script: podcastScripts,
          content: generatedContents,
        })
        .from(podcastScripts)
        .innerJoin(
          generatedContents,
          eq(generatedContents.id, podcastScripts.generatedContentId)
        )
        .where(eq(podcastScripts.id, podcastScriptId))
        .limit(1);

      if (!row) {
        throw new Error("Podcast script not found");
      }

      await db
        .update(mediaJobs)
        .set({
          status: "running",
          progressPct: 15,
          currentStep: "synthesizing_tts",
          startedAt: new Date(),
        })
        .where(eq(mediaJobs.id, mediaJobId));

      return row;
    });

    const ttsChunks = await step.run("synthesize-tts-segments", async () => {
      const speakers = scriptRow.script.speakersJson as ScriptSpeaker[];
      const segments = scriptRow.script.segmentsJson as ScriptSegment[];

      const tts = new GeminiTtsProvider();
      const speakerMap = new Map(speakers.map((s) => [s.id, s]));
      const tempKeys: string[] = [];
      let totalChars = 0;
      let totalDurationSec = 0;
      let usedModelId = "";

      // Group consecutive segments into <= 2200-char synthesis batches
      const groups: Array<{
        dialogue: string;
        batchSpeakers: Array<{ id: string; voiceId: string }>;
      }> = [];

      if (speakers.length === 2) {
        let currentText = "";
        for (const seg of segments) {
          const line = `${seg.speakerId}: ${seg.text}`;
          if (currentText.length + line.length > 2200 && currentText) {
            groups.push({
              dialogue: currentText,
              batchSpeakers: speakers.map((s) => ({
                id: s.id,
                voiceId: s.voiceId,
              })),
            });
            currentText = line;
          } else {
            currentText = currentText ? `${currentText}\n${line}` : line;
          }
        }
        if (currentText) {
          groups.push({
            dialogue: currentText,
            batchSpeakers: speakers.map((s) => ({
              id: s.id,
              voiceId: s.voiceId,
            })),
          });
        }
      } else {
        // 1 or 3+ speakers: synthesize per speaker turn/group cleanly
        for (const seg of segments) {
          const sp = speakerMap.get(seg.speakerId) ?? speakers[0]!;
          groups.push({
            dialogue: seg.text,
            batchSpeakers: [{ id: sp.id, voiceId: sp.voiceId }],
          });
        }
      }

      for (let i = 0; i < groups.length; i += 1) {
        const g = groups[i]!;
        totalChars += g.dialogue.length;
        const result = await tts.synthesizeSpeech({
          script: g.dialogue,
          language: scriptRow.content.language,
          speakers: g.batchSpeakers,
          speakingSpeed,
        });
        usedModelId = result.modelId;
        totalDurationSec += result.durationSec;

        const tmpKey = `tmp/${mediaJobId}/seg-${i}.wav`;
        await putStoredObjectBuffer({
          key: tmpKey,
          body: result.audioBuffer,
          contentType: "audio/wav",
        });
        tempKeys.push(tmpKey);
      }

      return {
        tempKeys,
        totalChars,
        totalDurationSec,
        modelId: usedModelId || "gemini-3.8-flash-tts",
        providerId: tts.providerId,
      };
    });

    const assetId = await step.run("stitch-and-finalize-audio", async () => {
      const db = getDb();
      await db
        .update(mediaJobs)
        .set({ progressPct: 75, currentStep: "stitching_audio" })
        .where(eq(mediaJobs.id, mediaJobId));

      const workerBaseUrl =
        process.env.WORKER_BASE_URL || "http://localhost:4001";
      const workerSecret = process.env.WORKER_SHARED_SECRET;
      if (!workerSecret) {
        throw new Error("WORKER_SHARED_SECRET is not configured");
      }

      const newAssetId = randomUUID();
      const workerRes = await fetch(
        `${workerBaseUrl}/jobs/stitch-podcast-audio`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${workerSecret}`,
          },
          body: JSON.stringify({
            workspaceId,
            podcastId: podcastScriptId,
            assetId: newAssetId,
            segmentKeys: ttsChunks.tempKeys,
            speakingSpeed,
          }),
        }
      );

      if (!workerRes.ok) {
        const errBody = await workerRes.json().catch(() => null);
        throw new Error(
          errBody?.message || `Audio worker returned HTTP ${workerRes.status}`
        );
      }

      const stitched = (await workerRes.json()) as {
        storageKey: string;
        mimeType: string;
        byteLength: number;
      };

      // Clean up temporary segment files from R2
      await Promise.allSettled(
        ttsChunks.tempKeys.map((k) => deleteStoredObject(k))
      );

      await db
        .update(podcastAudioAssets)
        .set({ isCurrent: false })
        .where(eq(podcastAudioAssets.podcastScriptId, podcastScriptId));

      await db.insert(podcastAudioAssets).values({
        id: newAssetId,
        podcastScriptId,
        scriptVersion: scriptRow.script.version,
        storageKey: stitched.storageKey,
        durationSec: ttsChunks.totalDurationSec,
        mimeType: stitched.mimeType,
        fileSizeBytes: stitched.byteLength,
        speakingSpeed,
        providerId: ttsChunks.providerId,
        modelId: ttsChunks.modelId,
        isCurrent: true,
      });

      await Promise.all([
        db
          .update(mediaJobs)
          .set({
            status: "succeeded",
            progressPct: 100,
            currentStep: "audio_ready",
            completedAt: new Date(),
          })
          .where(eq(mediaJobs.id, mediaJobId)),
        db.insert(usageRecords).values({
          userId,
          workspaceId,
          jobId: mediaJobId,
          category: "tts_chars",
          provider: ttsChunks.providerId,
          modelId: ttsChunks.modelId,
          units: ttsChunks.totalChars,
          metadata: { podcastScriptId, assetId: newAssetId },
        }),
      ]);

      return newAssetId;
    });

    return { podcastScriptId, assetId };
  }
);
