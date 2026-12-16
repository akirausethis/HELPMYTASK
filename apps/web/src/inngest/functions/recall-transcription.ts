import { randomUUID } from "node:crypto";
import { countLowConfidenceWords, DeepgramSttProvider } from "@helpmytask/ai";
import { LOW_CONFIDENCE_THRESHOLD } from "@helpmytask/core";
import {
  eq,
  getDb,
  mediaJobs,
  recallRecordings,
  recallSessions,
  studySessions,
  transcripts,
  transcriptWords,
  usageRecords,
} from "@helpmytask/db";
import { createPresignedGetUrl } from "@helpmytask/storage";
import { inngest } from "../client";

export const recallTranscriptionFunction = inngest.createFunction(
  {
    id: "recall-transcription",
    retries: 2,
    concurrency: { limit: 3, key: "event.data.workspaceId" },
    triggers: [{ event: "recall/transcription.requested" }],
    onFailure: async ({ event, error }) => {
      const data = event.data.event.data as {
        recallSessionId: string;
        studySessionId: string;
        mediaJobId: string;
      };
      const db = getDb();
      await Promise.all([
        db
          .update(recallSessions)
          .set({ status: "failed" })
          .where(eq(recallSessions.id, data.recallSessionId)),
        db
          .update(mediaJobs)
          .set({
            status: "failed",
            errorDetail: { message: error.message.slice(0, 500) },
            completedAt: new Date(),
          })
          .where(eq(mediaJobs.id, data.mediaJobId)),
      ]);
    },
  },
  async ({ event, step }) => {
    const {
      recallSessionId,
      studySessionId,
      recordingId,
      mediaJobId,
      workspaceId,
      userId,
      language,
    } = event.data as {
      recallSessionId: string;
      studySessionId: string;
      recordingId: string;
      mediaJobId: string;
      workspaceId: string;
      userId: string;
      language: "en" | "id";
    };

    const recording = await step.run("load-recording", async () => {
      const db = getDb();
      const [rec] = await db
        .select()
        .from(recallRecordings)
        .where(eq(recallRecordings.id, recordingId))
        .limit(1);

      if (!rec || rec.deletedAt) {
        throw new Error("Recall recording no longer exists.");
      }

      await Promise.all([
        db
          .update(recallSessions)
          .set({ status: "transcribing" })
          .where(eq(recallSessions.id, recallSessionId)),
        db
          .update(studySessions)
          .set({ status: "transcribing", updatedAt: new Date() })
          .where(eq(studySessions.id, studySessionId)),
        db
          .update(mediaJobs)
          .set({
            status: "running",
            progressPct: 25,
            currentStep: "transcribing_audio",
            startedAt: new Date(),
          })
          .where(eq(mediaJobs.id, mediaJobId)),
      ]);

      return rec;
    });

    const transcriptResult = await step.run("transcribe-deepgram", async () => {
      const signedAudioUrl = await createPresignedGetUrl({
        key: recording.storageKey,
        expiresInSeconds: 600,
      });

      const stt = new DeepgramSttProvider();
      const res = await stt.transcribeAudio({
        audioUrl: signedAudioUrl,
        language,
        verbatim: true,
      });

      const lowConfCount = countLowConfidenceWords(res.words);
      const db = getDb();

      const [existingTranscript] = await db
        .select()
        .from(transcripts)
        .where(eq(transcripts.recallRecordingId, recordingId))
        .limit(1);

      let transcriptId = existingTranscript?.id;

      if (existingTranscript) {
        await db
          .update(transcripts)
          .set({
            providerId: stt.providerId,
            modelId: res.modelId,
            languageDetected: res.languageDetected,
            verbatimText: res.verbatimText,
            meanConfidence: res.meanConfidence,
            lowConfidenceWordCount: lowConfCount,
            updatedAt: new Date(),
          })
          .where(eq(transcripts.id, existingTranscript.id));
        await db
          .delete(transcriptWords)
          .where(eq(transcriptWords.transcriptId, existingTranscript.id));
      } else {
        const [inserted] = await db
          .insert(transcripts)
          .values({
            recallRecordingId: recordingId,
            providerId: stt.providerId,
            modelId: res.modelId,
            languageDetected: res.languageDetected,
            verbatimText: res.verbatimText,
            meanConfidence: res.meanConfidence,
            lowConfidenceWordCount: lowConfCount,
          })
          .returning();
        transcriptId = inserted?.id;
      }

      if (!transcriptId) {
        throw new Error("Failed storing transcript row");
      }

      if (res.words.length > 0) {
        await db.insert(transcriptWords).values(
          res.words.map((w) => ({
            transcriptId,
            wordIndex: w.wordIndex,
            word: w.word,
            punctuatedWord: w.punctuatedWord,
            startMs: w.startMs,
            endMs: w.endMs,
            confidence: w.confidence,
            isFiller: w.isFiller,
            isLowConfidence: w.confidence < LOW_CONFIDENCE_THRESHOLD,
            speakerLabel: w.speakerLabel ?? null,
          }))
        );
      }

      await Promise.all([
        db
          .update(mediaJobs)
          .set({
            status: "succeeded",
            progressPct: 100,
            currentStep: "transcribed",
            completedAt: new Date(),
          })
          .where(eq(mediaJobs.id, mediaJobId)),
        db.insert(usageRecords).values({
          userId,
          workspaceId,
          jobId: mediaJobId,
          category: "stt_seconds",
          provider: stt.providerId,
          modelId: res.modelId,
          units: Math.max(1, Math.ceil(recording.durationSec)),
          metadata: { recallSessionId, recordingId },
        }),
      ]);

      return { transcriptId, lowConfCount };
    });

    // Chain evidence-based evaluation automatically
    await step.run("enqueue-evaluation", async () => {
      const evalJobId = randomUUID();
      const db = getDb();

      await db.insert(mediaJobs).values({
        id: evalJobId,
        workspaceId,
        userId,
        recallSessionId,
        jobType: "recall-evaluation",
        idempotencyKey: `recall-eval:${recallSessionId}:${transcriptResult.transcriptId}:${Date.now()}`,
        status: "queued",
        progressPct: 0,
        currentStep: "queued",
      });

      await inngest.send({
        name: "recall/evaluation.requested",
        data: {
          recallSessionId,
          studySessionId,
          transcriptId: transcriptResult.transcriptId,
          mediaJobId: evalJobId,
          workspaceId,
          userId,
          language,
        },
      });
    });

    return {
      recallSessionId,
      transcriptId: transcriptResult.transcriptId,
      lowConfidenceWords: transcriptResult.lowConfCount,
    };
  }
);
