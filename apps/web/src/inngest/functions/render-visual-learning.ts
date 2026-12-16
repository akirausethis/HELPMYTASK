import { randomUUID } from "node:crypto";
import {
  buildSrtSubtitles,
  compileVisualScenePrompt,
  GeminiTtsProvider,
  GeminiVideoProvider,
} from "@helpmytask/ai";
import {
  asc,
  eq,
  generatedContents,
  getDb,
  mediaJobs,
  usageRecords,
  visualScenes,
  visualStoryboards,
  visualVideoAssets,
} from "@helpmytask/db";
import {
  buildWorkspaceObjectKey,
  putStoredObjectBuffer,
} from "@helpmytask/storage";
import { inngest } from "../client";

export const renderVisualLearningFunction = inngest.createFunction(
  {
    id: "visual-video-rendering",
    retries: 1,
    // Strictly cap video generation concurrency per workspace
    concurrency: { limit: 2, key: "event.data.workspaceId" },
    triggers: [{ event: "visual/render.requested" }],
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
      storyboardId,
      mediaJobId,
      workspaceId,
      userId,
      requestedRenderMode,
    } = event.data as {
      storyboardId: string;
      mediaJobId: string;
      workspaceId: string;
      userId: string;
      requestedRenderMode: "ai_video" | "narrated_slides_fallback";
    };

    const data = await step.run("load-storyboard-and-scenes", async () => {
      const db = getDb();
      const [[sb], scenes] = await Promise.all([
        db
          .select({
            storyboard: visualStoryboards,
            content: generatedContents,
          })
          .from(visualStoryboards)
          .innerJoin(
            generatedContents,
            eq(generatedContents.id, visualStoryboards.generatedContentId)
          )
          .where(eq(visualStoryboards.id, storyboardId))
          .limit(1),
        db
          .select()
          .from(visualScenes)
          .where(eq(visualScenes.storyboardId, storyboardId))
          .orderBy(asc(visualScenes.sceneIndex)),
      ]);

      if (!sb || scenes.length === 0) {
        throw new Error("Storyboard or scenes not found");
      }

      await db
        .update(mediaJobs)
        .set({
          status: "running",
          progressPct: 10,
          currentStep: "generating_scenes",
          startedAt: new Date(),
        })
        .where(eq(mediaJobs.id, mediaJobId));

      return { sb, scenes };
    });

    const sceneArtifacts = await step.run(
      "generate-scenes-and-narration",
      async () => {
        const db = getDb();
        const workerBaseUrl =
          process.env.WORKER_BASE_URL || "http://localhost:4001";
        const workerSecret = process.env.WORKER_SHARED_SECRET;
        if (!workerSecret) {
          throw new Error("WORKER_SHARED_SECRET is not configured");
        }

        const styleBible = (data.sb.storyboard.characterBibleJson ?? {}) as {
          palette?: string;
          visualMotif?: string;
          consistencyNotes?: string;
        };
        const aspectRatio = data.sb.storyboard.aspectRatio as
          | "16:9"
          | "9:16"
          | "1:1";
        const language = data.sb.content.language;

        const tts = new GeminiTtsProvider();
        const videoProvider = new GeminiVideoProvider();

        let effectiveMode: "ai_video" | "narrated_slides_fallback" =
          requestedRenderMode;
        let totalVideoSeconds = 0;
        let totalTtsChars = 0;

        const renderedScenes: Array<{
          sceneId: string;
          sceneIndex: number;
          durationSec: number;
          videoKey: string | null;
          slideImageKey: string | null;
          audioKey: string | null;
          narrationText: string;
        }> = [];

        for (let i = 0; i < data.scenes.length; i += 1) {
          const scene = data.scenes[i]!;
          await db
            .update(visualScenes)
            .set({ status: "generating", updatedAt: new Date() })
            .where(eq(visualScenes.id, scene.id));

          // 1. Always render editorial slide PNG (serves as poster or narrated-slide alternative)
          const citationLabel = scene.sourceCitationsJson
            .map((c) => `p.${c.pageNumber}`)
            .join(", ");
          const slideRes = await fetch(`${workerBaseUrl}/jobs/render-slide`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${workerSecret}`,
            },
            body: JSON.stringify({
              workspaceId,
              storyboardId,
              sceneId: scene.id,
              sceneIndex: scene.sceneIndex,
              totalScenes: data.scenes.length,
              title: scene.title,
              onScreenText: scene.onScreenText,
              narrationSummary: scene.narrationText,
              citationLabel: citationLabel ? `Source: ${citationLabel}` : "",
              aspectRatio,
            }),
          });

          let slideImageKey: string | null = null;
          if (slideRes.ok) {
            const slideData = (await slideRes.json()) as { storageKey: string };
            slideImageKey = slideData.storageKey;
          }

          // 2. Scene narration audio via Gemini TTS
          let audioKey: string | null = null;
          let actualDuration = scene.durationSec;
          if (process.env.GEMINI_API_KEY?.trim()) {
            const audioRes = await tts.synthesizeSpeech({
              script: scene.narrationText,
              language,
              speakers: [{ id: "narrator", voiceId: "Kore" }],
            });
            totalTtsChars += scene.narrationText.length;
            actualDuration = Math.max(3, audioRes.durationSec);
            audioKey = buildWorkspaceObjectKey({
              workspaceId,
              category: "visual-scene",
              entityId: storyboardId,
              filename: `audio-${scene.id}.wav`,
            });
            await putStoredObjectBuffer({
              key: audioKey,
              body: audioRes.audioBuffer,
              contentType: "audio/wav",
            });
          }

          // 3. AI Video clip generation (with transparent fallback to narrated slides if unavailable)
          let videoKey: string | null = null;
          let fallbackNotice: string | null = null;
          if (effectiveMode === "ai_video") {
            try {
              const compiledPrompt = compileVisualScenePrompt({
                visualStyle: data.sb.storyboard.visualStyle,
                aspectRatio,
                styleBible,
                sceneTitle: scene.title,
                visualPrompt: scene.visualPrompt,
                onScreenText: scene.onScreenText,
              });

              const clip = await videoProvider.generateSceneClip({
                prompt: compiledPrompt,
                durationSec: Math.min(15, Math.max(3, scene.durationSec)),
                aspectRatio,
              });

              videoKey = buildWorkspaceObjectKey({
                workspaceId,
                category: "visual-scene",
                entityId: storyboardId,
                filename: `clip-${scene.id}.mp4`,
              });
              await putStoredObjectBuffer({
                key: videoKey,
                body: clip.videoBuffer,
                contentType: clip.mimeType,
              });
              totalVideoSeconds += clip.durationSec;
            } catch (vidErr) {
              // Transparently switch to Narrated Slide Alternative
              effectiveMode = "narrated_slides_fallback";
              fallbackNotice = `AI video unavailable (${
                vidErr instanceof Error ? vidErr.message : "provider error"
              }); switched to Narrated Slide Alternative.`;
            }
          }

          await db
            .update(visualScenes)
            .set({
              sceneSlideImageKey: slideImageKey,
              sceneAudioKey: audioKey,
              sceneVideoKey: videoKey,
              durationSec: actualDuration,
              status: "ready",
              errorMessage: fallbackNotice,
              updatedAt: new Date(),
            })
            .where(eq(visualScenes.id, scene.id));

          renderedScenes.push({
            sceneId: scene.id,
            sceneIndex: scene.sceneIndex,
            durationSec: actualDuration,
            videoKey,
            slideImageKey,
            audioKey,
            narrationText: scene.narrationText,
          });

          const pct = Math.min(
            75,
            15 + Math.round(((i + 1) / data.scenes.length) * 60)
          );
          await db
            .update(mediaJobs)
            .set({ progressPct: pct })
            .where(eq(mediaJobs.id, mediaJobId));
        }

        if (totalTtsChars > 0) {
          await db.insert(usageRecords).values({
            userId,
            workspaceId,
            jobId: mediaJobId,
            category: "tts_chars",
            provider: tts.providerId,
            modelId: process.env.AI_MODEL_TTS || "gemini-3.8-flash-tts",
            units: totalTtsChars,
            metadata: { storyboardId },
          });
        }
        if (totalVideoSeconds > 0) {
          await db.insert(usageRecords).values({
            userId,
            workspaceId,
            jobId: mediaJobId,
            category: "video_seconds",
            provider: videoProvider.providerId,
            modelId: process.env.AI_MODEL_VIDEO || "gemini-omni-1.2-flash",
            units: Math.round(totalVideoSeconds),
            metadata: { storyboardId },
          });
        }

        return { effectiveMode, renderedScenes };
      }
    );

    await step.run("compose-final-video-and-subtitles", async () => {
      const db = getDb();
      await db
        .update(mediaJobs)
        .set({ progressPct: 82, currentStep: "composing_video" })
        .where(eq(mediaJobs.id, mediaJobId));

      // Upload .srt subtitles if enabled
      let subtitleSrtKey: string | null = null;
      if (data.sb.storyboard.subtitleEnabled) {
        const srtText = buildSrtSubtitles(
          sceneArtifacts.renderedScenes.map((s) => ({
            sceneIndex: s.sceneIndex,
            durationSec: s.durationSec,
            text: s.narrationText,
          }))
        );
        subtitleSrtKey = buildWorkspaceObjectKey({
          workspaceId,
          category: "visual-render",
          entityId: storyboardId,
          filename: `subtitles-${randomUUID()}.srt`,
        });
        await putStoredObjectBuffer({
          key: subtitleSrtKey,
          body: Buffer.from(srtText, "utf8"),
          contentType: "application/x-subrip",
        });
      }

      const workerBaseUrl =
        process.env.WORKER_BASE_URL || "http://localhost:4001";
      const workerSecret = process.env.WORKER_SHARED_SECRET;
      if (!workerSecret) {
        throw new Error("WORKER_SHARED_SECRET is not configured");
      }

      const renderId = randomUUID();
      const composeRes = await fetch(
        `${workerBaseUrl}/jobs/render-visual-video`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${workerSecret}`,
          },
          body: JSON.stringify({
            workspaceId,
            storyboardId,
            renderId,
            aspectRatio: data.sb.storyboard.aspectRatio,
            scenes: sceneArtifacts.renderedScenes.map((s) => ({
              sceneIndex: s.sceneIndex,
              durationSec: s.durationSec,
              videoKey:
                sceneArtifacts.effectiveMode === "ai_video" ? s.videoKey : null,
              slideImageKey: s.slideImageKey,
              audioKey: s.audioKey,
            })),
          }),
        }
      );

      const composeData = (await composeRes.json().catch(() => null)) as {
        rendered?: boolean;
        storageKey?: string;
        byteLength?: number;
        resolution?: string;
      } | null;

      await db
        .update(visualStoryboards)
        .set({
          renderMode: sceneArtifacts.effectiveMode,
          updatedAt: new Date(),
        })
        .where(eq(visualStoryboards.id, storyboardId));

      if (composeData?.rendered && composeData.storageKey) {
        const totalDuration = sceneArtifacts.renderedScenes.reduce(
          (acc, s) => acc + s.durationSec,
          0
        );

        await db
          .update(visualVideoAssets)
          .set({ isCurrent: false })
          .where(eq(visualVideoAssets.storyboardId, storyboardId));

        await db.insert(visualVideoAssets).values({
          id: renderId,
          storyboardId,
          renderType: sceneArtifacts.effectiveMode,
          storageKey: composeData.storageKey,
          subtitleSrtKey,
          durationSec: totalDuration,
          resolution: composeData.resolution || "1280x720",
          fileSizeBytes: composeData.byteLength ?? 0,
          isCurrent: true,
        });
      }

      await db
        .update(mediaJobs)
        .set({
          status: "succeeded",
          progressPct: 100,
          currentStep: composeData?.rendered
            ? "video_ready"
            : "slides_and_audio_ready",
          completedAt: new Date(),
        })
        .where(eq(mediaJobs.id, mediaJobId));
    });

    return { storyboardId, renderMode: sceneArtifacts.effectiveMode };
  }
);
