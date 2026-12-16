import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  FLASHCARD_GENERATION_MODULE_ID,
  FLASHCARD_GENERATION_PROMPT_VERSION,
} from "@helpmytask/ai";
import {
  computeSm2NextReview,
  enforceRateLimit,
  flashcardPatchSchema,
  generateFlashcardsSchema,
  manualFlashcardCreateSchema,
  NotFoundError,
  ValidationError,
} from "@helpmytask/core";
import {
  and,
  asc,
  desc,
  documents,
  eq,
  flashcards,
  flashcardSets,
  generatedContents,
  generatedContentSources,
  getDb,
  inArray,
  isNull,
  mediaJobs,
} from "@helpmytask/db";
import { z } from "zod";
import { dispatchBackgroundEvent } from "@/lib/local-pipeline";
import {
  parseJsonBody,
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";
import { assertQuotaAvailable } from "@/lib/quota";

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const setId = url.searchParams.get("setId");
  const workspaceId = url.searchParams.get("workspaceId");
  const db = getDb();

  if (setId) {
    if (!z.string().uuid().safeParse(setId).success) {
      throw new ValidationError("Invalid flashcard set ID");
    }

    const [row] = await db
      .select({
        set: flashcardSets,
        content: generatedContents,
      })
      .from(flashcardSets)
      .innerJoin(
        generatedContents,
        eq(generatedContents.id, flashcardSets.generatedContentId)
      )
      .where(eq(flashcardSets.id, setId))
      .limit(1);

    if (!row) throw new NotFoundError("Flashcard set not found");
    await requireWorkspaceAccess(
      row.content.workspaceId,
      session.user.id,
      "viewer"
    );

    const cards = await db
      .select()
      .from(flashcards)
      .where(eq(flashcards.flashcardSetId, setId))
      .orderBy(asc(flashcards.position), asc(flashcards.createdAt));

    const now = Date.now();
    const dueCount = cards.filter(
      (c) => !c.nextReviewAt || c.nextReviewAt.getTime() <= now
    ).length;

    return NextResponse.json({
      set: {
        id: row.set.id,
        generatedContentId: row.content.id,
        workspaceId: row.content.workspaceId,
        title: row.content.title,
        language: row.content.language,
        status: row.content.status,
        cardCount: cards.length,
        dueCount,
        createdAt: row.set.createdAt.toISOString(),
      },
      cards: cards.map((c) => ({
        ...c,
        nextReviewAt: c.nextReviewAt ? c.nextReviewAt.toISOString() : null,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      })),
    });
  }

  if (!workspaceId || !z.string().uuid().safeParse(workspaceId).success) {
    throw new ValidationError("workspaceId or setId is required");
  }

  await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");

  const sets = await db
    .select({
      id: flashcardSets.id,
      generatedContentId: generatedContents.id,
      title: generatedContents.title,
      language: generatedContents.language,
      status: generatedContents.status,
      cardCount: flashcardSets.cardCount,
      createdAt: flashcardSets.createdAt,
    })
    .from(flashcardSets)
    .innerJoin(
      generatedContents,
      eq(generatedContents.id, flashcardSets.generatedContentId)
    )
    .where(eq(generatedContents.workspaceId, workspaceId))
    .orderBy(desc(flashcardSets.createdAt))
    .limit(50);

  return NextResponse.json({
    items: sets.map((s) => ({
      ...s,
      createdAt: s.createdAt.toISOString(),
    })),
  });
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  await enforceRateLimit(`flashcards:write:${session.user.id}`, 30, 60_000);

  const raw = await req.json().catch(() => null);
  if (!raw || typeof raw !== "object") {
    throw new ValidationError("Invalid JSON request body");
  }

  const db = getDb();

  // Branch 1: Manual card creation inside an existing flashcard set
  if ("flashcardSetId" in raw) {
    const input = manualFlashcardCreateSchema.parse(raw);
    const [row] = await db
      .select({
        set: flashcardSets,
        content: generatedContents,
      })
      .from(flashcardSets)
      .innerJoin(
        generatedContents,
        eq(generatedContents.id, flashcardSets.generatedContentId)
      )
      .where(eq(flashcardSets.id, input.flashcardSetId))
      .limit(1);

    if (!row) throw new NotFoundError("Flashcard set not found");
    await requireWorkspaceAccess(
      row.content.workspaceId,
      session.user.id,
      "editor"
    );

    const existingCards = await db
      .select({ id: flashcards.id })
      .from(flashcards)
      .where(eq(flashcards.flashcardSetId, input.flashcardSetId));

    const [created] = await db
      .insert(flashcards)
      .values({
        flashcardSetId: input.flashcardSetId,
        userId: session.user.id,
        cardType: input.cardType,
        front: input.front,
        back: input.back,
        explanation: input.explanation,
        difficulty: input.difficulty,
        topic: input.topic,
        learningObjective: input.learningObjective,
        sourceDocumentId: input.sourceDocumentId ?? null,
        sourcePage: input.sourcePage ?? null,
        position: existingCards.length,
      })
      .returning();

    await db
      .update(flashcardSets)
      .set({
        cardCount: existingCards.length + 1,
        updatedAt: new Date(),
      })
      .where(eq(flashcardSets.id, input.flashcardSetId));

    return NextResponse.json({ card: created }, { status: 201 });
  }

  // Branch 2: AI Flashcard Set generation via Inngest
  const input = generateFlashcardsSchema.parse(raw);
  await requireWorkspaceAccess(input.workspaceId, session.user.id, "editor");
  await assertQuotaAvailable(session.user.id, "llm");

  const validDocs = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.workspaceId, input.workspaceId),
        inArray(documents.id, input.documentIds),
        eq(documents.ingestionStatus, "ready"),
        isNull(documents.deletedAt)
      )
    );

  if (validDocs.length !== new Set(input.documentIds).size) {
    throw new ValidationError(
      "All selected documents must exist and be in 'ready' status"
    );
  }

  const promptVersion = `${FLASHCARD_GENERATION_MODULE_ID}@${FLASHCARD_GENERATION_PROMPT_VERSION}`;
  const jobId = randomUUID();

  const created = await db.transaction(async (tx) => {
    const [content] = await tx
      .insert(generatedContents)
      .values({
        workspaceId: input.workspaceId,
        createdBy: session.user.id,
        kind: "flashcard_set",
        title: input.title,
        language: input.language,
        status: "generating",
        promptVersion,
        configJson: input as unknown as Record<string, unknown>,
      })
      .returning();

    if (!content) throw new Error("Failed creating generated_contents");

    await tx.insert(generatedContentSources).values(
      [...new Set(input.documentIds)].map((docId) => ({
        generatedContentId: content.id,
        documentId: docId,
      }))
    );

    const [setRow] = await tx
      .insert(flashcardSets)
      .values({
        generatedContentId: content.id,
        cardCount: 0,
        schedulingAlgorithm: "sm2",
      })
      .returning();

    if (!setRow) throw new Error("Failed creating flashcard_sets");

    await tx.insert(mediaJobs).values({
      id: jobId,
      workspaceId: input.workspaceId,
      userId: session.user.id,
      generatedContentId: content.id,
      jobType: "flashcard-generation",
      idempotencyKey: `flashcards:${content.id}`,
      status: "queued",
      progressPct: 0,
      currentStep: "queued",
    });

    return { content, setRow };
  });

  await dispatchBackgroundEvent({
    name: "study/flashcards.requested",
    data: {
      generatedContentId: created.content.id,
      flashcardSetId: created.setRow.id,
      mediaJobId: jobId,
      workspaceId: input.workspaceId,
      userId: session.user.id,
      documentIds: [...new Set(input.documentIds)],
      language: input.language,
      cardCount: input.cardCount,
      cardTypes: input.cardTypes,
      difficulty: input.difficulty,
    },
  });

  return NextResponse.json(
    {
      flashcardSetId: created.setRow.id,
      generatedContentId: created.content.id,
      jobId,
      status: "generating",
    },
    { status: 202 }
  );
});

export const PATCH = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const input = await parseJsonBody(req, flashcardPatchSchema);
  const db = getDb();

  const [row] = await db
    .select({
      card: flashcards,
      workspaceId: generatedContents.workspaceId,
    })
    .from(flashcards)
    .innerJoin(
      flashcardSets,
      eq(flashcardSets.id, flashcards.flashcardSetId)
    )
    .innerJoin(
      generatedContents,
      eq(generatedContents.id, flashcardSets.generatedContentId)
    )
    .where(eq(flashcards.id, input.cardId))
    .limit(1);

  if (!row) throw new NotFoundError("Flashcard not found");
  await requireWorkspaceAccess(row.workspaceId, session.user.id, "editor");

  if (input.action === "rate-card") {
    const schedule = computeSm2NextReview(
      {
        repetitions: row.card.sm2Repetitions,
        intervalDays: row.card.sm2IntervalDays,
        easeFactor: row.card.sm2EaseFactor,
      },
      input.confidence
    );

    const [updated] = await db
      .update(flashcards)
      .set({
        sm2Repetitions: schedule.repetitions,
        sm2IntervalDays: schedule.intervalDays,
        sm2EaseFactor: schedule.easeFactor,
        nextReviewAt: schedule.nextReviewAt,
        lastConfidence: input.confidence,
        updatedAt: new Date(),
      })
      .where(eq(flashcards.id, input.cardId))
      .returning();

    return NextResponse.json({ card: updated });
  }

  const updateFields: Partial<typeof flashcards.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (input.cardType !== undefined) updateFields.cardType = input.cardType;
  if (input.front !== undefined) updateFields.front = input.front;
  if (input.back !== undefined) updateFields.back = input.back;
  if (input.explanation !== undefined) {
    updateFields.explanation = input.explanation;
  }
  if (input.difficulty !== undefined) {
    updateFields.difficulty = input.difficulty;
  }
  if (input.topic !== undefined) updateFields.topic = input.topic;
  if (input.learningObjective !== undefined) {
    updateFields.learningObjective = input.learningObjective;
  }

  const [updated] = await db
    .update(flashcards)
    .set(updateFields)
    .where(eq(flashcards.id, input.cardId))
    .returning();

  return NextResponse.json({ card: updated });
});

export const DELETE = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const cardId = url.searchParams.get("cardId");
  const setId = url.searchParams.get("setId");
  const db = getDb();

  if (cardId) {
    if (!z.string().uuid().safeParse(cardId).success) {
      throw new ValidationError("Invalid cardId");
    }

    const [row] = await db
      .select({
        card: flashcards,
        workspaceId: generatedContents.workspaceId,
      })
      .from(flashcards)
      .innerJoin(
        flashcardSets,
        eq(flashcardSets.id, flashcards.flashcardSetId)
      )
      .innerJoin(
        generatedContents,
        eq(generatedContents.id, flashcardSets.generatedContentId)
      )
      .where(eq(flashcards.id, cardId))
      .limit(1);

    if (!row) throw new NotFoundError("Card not found");
    await requireWorkspaceAccess(row.workspaceId, session.user.id, "editor");

    await db.delete(flashcards).where(eq(flashcards.id, cardId));
    const remaining = await db
      .select({ id: flashcards.id })
      .from(flashcards)
      .where(eq(flashcards.flashcardSetId, row.card.flashcardSetId));

    await db
      .update(flashcardSets)
      .set({ cardCount: remaining.length, updatedAt: new Date() })
      .where(eq(flashcardSets.id, row.card.flashcardSetId));

    return NextResponse.json({ deleted: true, cardId });
  }

  if (setId && z.string().uuid().safeParse(setId).success) {
    const [row] = await db
      .select({
        set: flashcardSets,
        content: generatedContents,
      })
      .from(flashcardSets)
      .innerJoin(
        generatedContents,
        eq(generatedContents.id, flashcardSets.generatedContentId)
      )
      .where(eq(flashcardSets.id, setId))
      .limit(1);

    if (!row) throw new NotFoundError("Flashcard set not found");
    await requireWorkspaceAccess(
      row.content.workspaceId,
      session.user.id,
      "editor"
    );

    await db
      .delete(generatedContents)
      .where(eq(generatedContents.id, row.content.id));

    return NextResponse.json({ deleted: true, setId });
  }

  throw new ValidationError("cardId or setId is required");
});
