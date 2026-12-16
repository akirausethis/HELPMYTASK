import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  NotFoundError,
  updateTranscriptSchema,
  ValidationError,
} from "@helpmytask/core";
import {
  asc,
  eq,
  getDb,
  mediaJobs,
  recallRecordings,
  recallSessions,
  studySessions,
  transcripts,
  transcriptWords,
} from "@helpmytask/db";
import { z } from "zod";
import { dispatchBackgroundEvent } from "@/lib/local-pipeline";
import {
  parseJsonBody,
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const transcriptId = url.searchParams.get("transcriptId");

  if (!transcriptId || !z.string().uuid().safeParse(transcriptId).success) {
    throw new ValidationError("Valid transcriptId is required");
  }

  const db = getDb();
  const [row] = await db
    .select({
      transcript: transcripts,
      study: studySessions,
    })
    .from(transcripts)
    .innerJoin(
      recallRecordings,
      eq(recallRecordings.id, transcripts.recallRecordingId)
    )
    .innerJoin(
      recallSessions,
      eq(recallSessions.id, recallRecordings.recallSessionId)
    )
    .innerJoin(
      studySessions,
      eq(studySessions.id, recallSessions.studySessionId)
    )
    .where(eq(transcripts.id, transcriptId))
    .limit(1);

  if (!row) throw new NotFoundError("Transcript not found");
  await requireWorkspaceAccess(
    row.study.workspaceId,
    session.user.id,
    "viewer"
  );

  const words = await db
    .select()
    .from(transcriptWords)
    .where(eq(transcriptWords.transcriptId, transcriptId))
    .orderBy(asc(transcriptWords.wordIndex));

  return NextResponse.json({
    transcript: row.transcript,
    words,
  });
});

export const PATCH = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const input = await parseJsonBody(req, updateTranscriptSchema);
  const db = getDb();

  const [row] = await db
    .select({
      transcript: transcripts,
      recall: recallSessions,
      study: studySessions,
    })
    .from(transcripts)
    .innerJoin(
      recallRecordings,
      eq(recallRecordings.id, transcripts.recallRecordingId)
    )
    .innerJoin(
      recallSessions,
      eq(recallSessions.id, recallRecordings.recallSessionId)
    )
    .innerJoin(
      studySessions,
      eq(studySessions.id, recallSessions.studySessionId)
    )
    .where(eq(transcripts.id, input.transcriptId))
    .limit(1);

  if (!row) throw new NotFoundError("Transcript not found");
  await requireWorkspaceAccess(
    row.study.workspaceId,
    session.user.id,
    "viewer"
  );

  if (input.wordEdits && input.wordEdits.length > 0) {
    for (const edit of input.wordEdits) {
      await db
        .update(transcriptWords)
        .set({ userEditedWord: edit.userEditedWord })
        .where(eq(transcriptWords.id, edit.wordId));
    }
  }

  let nextEditedText = input.editedText;
  if (!nextEditedText && input.wordEdits && input.wordEdits.length > 0) {
    const words = await db
      .select()
      .from(transcriptWords)
      .where(eq(transcriptWords.transcriptId, row.transcript.id))
      .orderBy(asc(transcriptWords.wordIndex));

    nextEditedText = words
      .map((w) => w.userEditedWord ?? w.punctuatedWord)
      .join(" ");
  }

  const [updated] = await db
    .update(transcripts)
    .set({
      ...(nextEditedText !== undefined ? { editedText: nextEditedText } : {}),
      isUserCorrected: true,
      updatedAt: new Date(),
    })
    .where(eq(transcripts.id, row.transcript.id))
    .returning();

  if (input.reEvaluate) {
    const jobId = randomUUID();
    await db.insert(mediaJobs).values({
      id: jobId,
      workspaceId: row.study.workspaceId,
      userId: session.user.id,
      recallSessionId: row.recall.id,
      jobType: "recall-evaluation",
      idempotencyKey: `recall-eval:${row.recall.id}:${Date.now()}`,
      status: "queued",
      progressPct: 0,
      currentStep: "queued",
    });

    await dispatchBackgroundEvent({
      name: "recall/evaluation.requested",
      data: {
        recallSessionId: row.recall.id,
        studySessionId: row.study.id,
        transcriptId: row.transcript.id,
        mediaJobId: jobId,
        workspaceId: row.study.workspaceId,
        userId: session.user.id,
        language: row.study.language,
      },
    });
  }

  return NextResponse.json({
    transcript: updated,
    reEvaluationQueued: Boolean(input.reEvaluate),
  });
});
