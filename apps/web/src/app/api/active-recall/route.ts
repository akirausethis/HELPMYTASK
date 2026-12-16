import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  activeRecallActionSchema,
  createStudySessionSchema,
  enforceRateLimit,
  NotFoundError,
  ValidationError,
} from "@helpmytask/core";
import {
  and,
  asc,
  desc,
  documentPages,
  documents,
  eq,
  getDb,
  gte,
  inArray,
  isNull,
  lte,
  mediaJobs,
  recallEvaluations,
  recallRecordings,
  recallSessions,
  studySessions,
  transcripts,
  transcriptWords,
  users,
} from "@helpmytask/db";
import {
  buildWorkspaceObjectKey,
  createPresignedGetUrl,
  createPresignedPutUrl,
  headStoredObject,
} from "@helpmytask/storage";
import { z } from "zod";
import { dispatchBackgroundEvent } from "@/lib/local-pipeline";
import {
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const studySessionId = url.searchParams.get("sessionId");
  const workspaceId = url.searchParams.get("workspaceId");
  const db = getDb();

  if (studySessionId) {
    if (!z.string().uuid().safeParse(studySessionId).success) {
      throw new ValidationError("Invalid study session ID");
    }

    const [study] = await db
      .select()
      .from(studySessions)
      .where(eq(studySessions.id, studySessionId))
      .limit(1);

    if (!study) throw new NotFoundError("Study session not found");
    await requireWorkspaceAccess(study.workspaceId, session.user.id, "viewer");

    const docIds = [
      ...new Set(study.selectedDocumentsJson.map((d) => d.documentId)),
    ];

    const [docRows, recallRows] = await Promise.all([
      docIds.length > 0
        ? db
            .select()
            .from(documents)
            .where(
              and(inArray(documents.id, docIds), isNull(documents.deletedAt))
            )
        : Promise.resolve([]),
      db
        .select()
        .from(recallSessions)
        .where(eq(recallSessions.studySessionId, study.id))
        .orderBy(desc(recallSessions.attemptNumber)),
    ]);

    // Load reading pages scoped to selectedDocumentsJson
    const shouldHideMaterial =
      study.hideMaterialDuringRecall &&
      ["recall_ready", "recording", "transcribing", "evaluating"].includes(
        study.status
      );

    const readingPages = shouldHideMaterial
      ? []
      : await Promise.all(
          study.selectedDocumentsJson.map(async (scope) => {
            const pageConds = [eq(documentPages.documentId, scope.documentId)];
            if (scope.pageStart) {
              pageConds.push(gte(documentPages.pageNumber, scope.pageStart));
            }
            if (scope.pageEnd) {
              pageConds.push(lte(documentPages.pageNumber, scope.pageEnd));
            }

            const pages = await db
              .select({
                pageNumber: documentPages.pageNumber,
                normalizedText: documentPages.normalizedText,
                extractionMethod: documentPages.extractionMethod,
                warningsJson: documentPages.warningsJson,
              })
              .from(documentPages)
              .where(and(...pageConds))
              .orderBy(asc(documentPages.pageNumber));

            const docMeta = docRows.find((d) => d.id === scope.documentId);
            return {
              documentId: scope.documentId,
              title: docMeta?.title ?? "Document",
              pages,
            };
          })
        );

    const latestRecall = recallRows[0] ?? null;
    let recording: {
      id: string;
      durationSec: number;
      audioSignedUrl: string | null;
    } | null = null;
    let transcript: {
      id: string;
      verbatimText: string;
      editedText: string | null;
      languageDetected: string;
      meanConfidence: number;
      lowConfidenceWordCount: number;
      isUserCorrected: boolean;
      words: Array<{
        id: string;
        wordIndex: number;
        word: string;
        punctuatedWord: string;
        startMs: number;
        endMs: number;
        confidence: number;
        isFiller: boolean;
        isLowConfidence: boolean;
        userEditedWord: string | null;
      }>;
    } | null = null;
    let evaluation: Record<string, unknown> | null = null;

    if (latestRecall) {
      const [rec] = await db
        .select()
        .from(recallRecordings)
        .where(
          and(
            eq(recallRecordings.recallSessionId, latestRecall.id),
            isNull(recallRecordings.deletedAt)
          )
        )
        .orderBy(desc(recallRecordings.createdAt))
        .limit(1);

      if (rec) {
        let audioSignedUrl: string | null = null;
        try {
          audioSignedUrl = await createPresignedGetUrl({
            key: rec.storageKey,
            expiresInSeconds: 300,
          });
        } catch {
          audioSignedUrl = null;
        }
        recording = {
          id: rec.id,
          durationSec: rec.durationSec,
          audioSignedUrl,
        };

        const [tr] = await db
          .select()
          .from(transcripts)
          .where(eq(transcripts.recallRecordingId, rec.id))
          .limit(1);

        if (tr) {
          const words = await db
            .select()
            .from(transcriptWords)
            .where(eq(transcriptWords.transcriptId, tr.id))
            .orderBy(asc(transcriptWords.wordIndex));

          transcript = {
            id: tr.id,
            verbatimText: tr.verbatimText,
            editedText: tr.editedText,
            languageDetected: tr.languageDetected,
            meanConfidence: tr.meanConfidence,
            lowConfidenceWordCount: tr.lowConfidenceWordCount,
            isUserCorrected: tr.isUserCorrected,
            words,
          };
        }
      }

      const [ev] = await db
        .select()
        .from(recallEvaluations)
        .where(eq(recallEvaluations.recallSessionId, latestRecall.id))
        .orderBy(desc(recallEvaluations.createdAt))
        .limit(1);

      if (ev) {
        evaluation = {
          id: ev.id,
          overallScore: ev.overallScore,
          rubricScores: ev.rubricScoresJson,
          correctlyExplained: ev.correctlyExplainedJson,
          missingConcepts: ev.missingConceptsJson,
          incorrectExplanations: ev.incorrectExplanationsJson,
          omittedTerminology: ev.omittedTerminologyJson,
          unsupportedStatements: ev.unsupportedStatementsJson,
          suggestedCorrections: ev.suggestedCorrectionsJson,
          topicsToReview: ev.topicsToReviewJson,
          followUpPlan: ev.followUpPlanJson,
          createdAt: ev.createdAt.toISOString(),
        };
      }
    }

    return NextResponse.json({
      studySession: {
        ...study,
        readingStartedAt: study.readingStartedAt
          ? study.readingStartedAt.toISOString()
          : null,
        readingEndsAt: study.readingEndsAt
          ? study.readingEndsAt.toISOString()
          : null,
        createdAt: study.createdAt.toISOString(),
        updatedAt: study.updatedAt.toISOString(),
      },
      recallSession: latestRecall
        ? {
            ...latestRecall,
            consentConfirmedAt: latestRecall.consentConfirmedAt
              ? latestRecall.consentConfirmedAt.toISOString()
              : null,
            startedAt: latestRecall.startedAt
              ? latestRecall.startedAt.toISOString()
              : null,
            endedAt: latestRecall.endedAt
              ? latestRecall.endedAt.toISOString()
              : null,
            createdAt: latestRecall.createdAt.toISOString(),
          }
        : null,
      materialHidden: shouldHideMaterial,
      readingMaterials: readingPages,
      recording,
      transcript,
      evaluation,
    });
  }

  if (!workspaceId || !z.string().uuid().safeParse(workspaceId).success) {
    throw new ValidationError("workspaceId or sessionId is required");
  }

  await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");

  const items = await db
    .select()
    .from(studySessions)
    .where(eq(studySessions.workspaceId, workspaceId))
    .orderBy(desc(studySessions.createdAt))
    .limit(30);

  return NextResponse.json({
    items: items.map((s) => ({
      ...s,
      readingStartedAt: s.readingStartedAt
        ? s.readingStartedAt.toISOString()
        : null,
      readingEndsAt: s.readingEndsAt ? s.readingEndsAt.toISOString() : null,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    })),
  });
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  await enforceRateLimit(`recall:${session.user.id}`, 60, 60_000);

  const raw = await req.json().catch(() => null);
  if (!raw || typeof raw !== "object") {
    throw new ValidationError("Invalid JSON request body");
  }

  const db = getDb();

  // Action branch
  if ("action" in raw) {
    const input = activeRecallActionSchema.parse(raw);

    if (input.action === "start-reading") {
      const [study] = await db
        .select()
        .from(studySessions)
        .where(eq(studySessions.id, input.studySessionId))
        .limit(1);
      if (!study) throw new NotFoundError("Study session not found");
      await requireWorkspaceAccess(
        study.workspaceId,
        session.user.id,
        "viewer"
      );

      const now = new Date();
      const endsAt = new Date(now.getTime() + study.readingDurationSec * 1000);

      const [updated] = await db
        .update(studySessions)
        .set({
          status: "reading",
          readingStartedAt: now,
          readingEndsAt: endsAt,
          updatedAt: now,
        })
        .where(eq(studySessions.id, study.id))
        .returning();

      return NextResponse.json({ studySession: updated });
    }

    if (input.action === "enter-recall") {
      const [study] = await db
        .select()
        .from(studySessions)
        .where(eq(studySessions.id, input.studySessionId))
        .limit(1);
      if (!study) throw new NotFoundError("Study session not found");
      await requireWorkspaceAccess(
        study.workspaceId,
        session.user.id,
        "viewer"
      );

      await db
        .update(studySessions)
        .set({ status: "recall_ready", updatedAt: new Date() })
        .where(eq(studySessions.id, study.id));

      const existing = await db
        .select()
        .from(recallSessions)
        .where(eq(recallSessions.studySessionId, study.id))
        .orderBy(desc(recallSessions.attemptNumber));

      const latest = existing[0];
      if (latest && latest.status === "pending_consent") {
        return NextResponse.json({ recallSession: latest });
      }

      const [createdRecall] = await db
        .insert(recallSessions)
        .values({
          studySessionId: study.id,
          attemptNumber: (latest?.attemptNumber ?? 0) + 1,
          parentRecallSessionId: latest?.id ?? null,
          status: "pending_consent",
        })
        .returning();

      return NextResponse.json({ recallSession: createdRecall });
    }

    if (input.action === "confirm-consent") {
      const [row] = await db
        .select({ recall: recallSessions, study: studySessions })
        .from(recallSessions)
        .innerJoin(
          studySessions,
          eq(studySessions.id, recallSessions.studySessionId)
        )
        .where(eq(recallSessions.id, input.recallSessionId))
        .limit(1);
      if (!row) throw new NotFoundError("Recall session not found");
      await requireWorkspaceAccess(
        row.study.workspaceId,
        session.user.id,
        "viewer"
      );

      const now = new Date();
      const [updatedRecall] = await db
        .update(recallSessions)
        .set({
          consentConfirmedAt: now,
          status: "recording",
          startedAt: now,
        })
        .where(eq(recallSessions.id, row.recall.id))
        .returning();

      await db
        .update(studySessions)
        .set({ status: "recording", updatedAt: now })
        .where(eq(studySessions.id, row.study.id));

      return NextResponse.json({ recallSession: updatedRecall });
    }

    if (input.action === "init-recording-upload") {
      const [row] = await db
        .select({ recall: recallSessions, study: studySessions })
        .from(recallSessions)
        .innerJoin(
          studySessions,
          eq(studySessions.id, recallSessions.studySessionId)
        )
        .where(eq(recallSessions.id, input.recallSessionId))
        .limit(1);
      if (!row) throw new NotFoundError("Recall session not found");
      await requireWorkspaceAccess(
        row.study.workspaceId,
        session.user.id,
        "viewer"
      );

      if (!row.recall.consentConfirmedAt) {
        throw new ValidationError(
          "Explicit microphone consent must be confirmed before uploading audio"
        );
      }

      const [userRow] = await db
        .select({ retentionDaysAudio: users.retentionDaysAudio })
        .from(users)
        .where(eq(users.id, session.user.id))
        .limit(1);

      const retainedUntil =
        userRow?.retentionDaysAudio !== null &&
        userRow?.retentionDaysAudio !== undefined
          ? new Date(
              Date.now() + userRow.retentionDaysAudio * 24 * 60 * 60 * 1000
            )
          : null;

      const recordingId = randomUUID();
      const ext = input.mimeType.includes("mp4") ? "mp4" : "webm";
      const storageKey = buildWorkspaceObjectKey({
        workspaceId: row.study.workspaceId,
        category: "recall-recording",
        entityId: row.recall.id,
        filename: `recording-${recordingId}.${ext}`,
      });

      await db.insert(recallRecordings).values({
        id: recordingId,
        recallSessionId: row.recall.id,
        storageKey,
        mimeType: input.mimeType,
        durationSec: 0,
        fileSizeBytes: input.fileSizeBytes,
        retainedUntil,
      });

      const presignedUrl = await createPresignedPutUrl({
        key: storageKey,
        contentType: input.mimeType,
        expiresInSeconds: 600,
      });

      return NextResponse.json(
        { recordingId, storageKey, presignedUrl },
        { status: 201 }
      );
    }

    if (input.action === "complete-recording") {
      const [row] = await db
        .select({
          recall: recallSessions,
          study: studySessions,
          recording: recallRecordings,
        })
        .from(recallRecordings)
        .innerJoin(
          recallSessions,
          eq(recallSessions.id, recallRecordings.recallSessionId)
        )
        .innerJoin(
          studySessions,
          eq(studySessions.id, recallSessions.studySessionId)
        )
        .where(
          and(
            eq(recallRecordings.id, input.recordingId),
            eq(recallSessions.id, input.recallSessionId)
          )
        )
        .limit(1);

      if (!row) throw new NotFoundError("Recall recording not found");
      await requireWorkspaceAccess(
        row.study.workspaceId,
        session.user.id,
        "viewer"
      );

      await headStoredObject(row.recording.storageKey);

      const jobId = randomUUID();
      await Promise.all([
        db
          .update(recallRecordings)
          .set({ durationSec: input.durationSec })
          .where(eq(recallRecordings.id, row.recording.id)),
        db
          .update(recallSessions)
          .set({ status: "uploaded", endedAt: new Date() })
          .where(eq(recallSessions.id, row.recall.id)),
        db.insert(mediaJobs).values({
          id: jobId,
          workspaceId: row.study.workspaceId,
          userId: session.user.id,
          recallSessionId: row.recall.id,
          jobType: "recall-transcription",
          idempotencyKey: `recall-stt:${row.recording.id}`,
          status: "queued",
          progressPct: 0,
          currentStep: "queued",
        }),
      ]);

      await dispatchBackgroundEvent({
        name: "recall/transcription.requested",
        data: {
          recallSessionId: row.recall.id,
          studySessionId: row.study.id,
          recordingId: row.recording.id,
          mediaJobId: jobId,
          workspaceId: row.study.workspaceId,
          userId: session.user.id,
          language: row.study.language,
        },
      });

      return NextResponse.json(
        { status: "transcribing_queued", jobId },
        { status: 202 }
      );
    }

    if (input.action === "trigger-evaluation") {
      const [row] = await db
        .select({
          recall: recallSessions,
          study: studySessions,
          recording: recallRecordings,
          transcript: transcripts,
        })
        .from(recallSessions)
        .innerJoin(
          studySessions,
          eq(studySessions.id, recallSessions.studySessionId)
        )
        .innerJoin(
          recallRecordings,
          eq(recallRecordings.recallSessionId, recallSessions.id)
        )
        .innerJoin(
          transcripts,
          eq(transcripts.recallRecordingId, recallRecordings.id)
        )
        .where(eq(recallSessions.id, input.recallSessionId))
        .limit(1);

      if (!row) throw new NotFoundError("Transcript for recall session not found");
      await requireWorkspaceAccess(
        row.study.workspaceId,
        session.user.id,
        "viewer"
      );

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

      return NextResponse.json({ status: "evaluating_queued", jobId }, { status: 202 });
    }

    // create-second-recall based on followUpPlan
    const [parent] = await db
      .select({ recall: recallSessions, study: studySessions })
      .from(recallSessions)
      .innerJoin(
        studySessions,
        eq(studySessions.id, recallSessions.studySessionId)
      )
      .where(eq(recallSessions.id, input.parentRecallSessionId))
      .limit(1);

    if (!parent) throw new NotFoundError("Parent recall session not found");
    await requireWorkspaceAccess(
      parent.study.workspaceId,
      session.user.id,
      "viewer"
    );

    const [ev] = await db
      .select()
      .from(recallEvaluations)
      .where(eq(recallEvaluations.recallSessionId, parent.recall.id))
      .orderBy(desc(recallEvaluations.createdAt))
      .limit(1);

    const plan = ev?.followUpPlanJson as
      | {
          suggestedReadingDurationSec?: number;
          suggestedRecallDurationSec?: number;
          focusPages?: Array<{ documentId: string; pageNumber: number }>;
        }
      | undefined;

    const focusDocs =
      plan?.focusPages && plan.focusPages.length > 0
        ? plan.focusPages.map((fp) => ({
            documentId: fp.documentId,
            pageStart: fp.pageNumber,
            pageEnd: fp.pageNumber,
          }))
        : parent.study.selectedDocumentsJson;

    const [newStudy] = await db
      .insert(studySessions)
      .values({
        workspaceId: parent.study.workspaceId,
        userId: session.user.id,
        title: `${parent.study.title} (2nd Recall)`,
        language: parent.study.language,
        selectedDocumentsJson: focusDocs,
        readingDurationSec:
          plan?.suggestedReadingDurationSec ?? parent.study.readingDurationSec,
        recallDurationSec:
          plan?.suggestedRecallDurationSec ?? parent.study.recallDurationSec,
        hideMaterialDuringRecall: parent.study.hideMaterialDuringRecall,
        status: "planned",
      })
      .returning();

    return NextResponse.json({ studySession: newStudy }, { status: 201 });
  }

  // Create new Study Session
  const input = createStudySessionSchema.parse(raw);
  await requireWorkspaceAccess(input.workspaceId, session.user.id, "viewer");

  const docIds = [...new Set(input.selectedDocuments.map((d) => d.documentId))];
  const readyDocs = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.workspaceId, input.workspaceId),
        inArray(documents.id, docIds),
        eq(documents.ingestionStatus, "ready"),
        isNull(documents.deletedAt)
      )
    );

  if (readyDocs.length !== docIds.length) {
    throw new ValidationError(
      "All selected documents must exist and be in 'ready' status"
    );
  }

  const [created] = await db
    .insert(studySessions)
    .values({
      workspaceId: input.workspaceId,
      userId: session.user.id,
      title: input.title,
      language: input.language,
      selectedDocumentsJson: input.selectedDocuments,
      readingDurationSec: input.readingDurationSec,
      recallDurationSec: input.recallDurationSec,
      hideMaterialDuringRecall: input.hideMaterialDuringRecall,
      status: "planned",
    })
    .returning();

  return NextResponse.json({ studySession: created }, { status: 201 });
});
