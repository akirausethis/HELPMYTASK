import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  GeminiLlmProvider,
  QUIZ_GENERATION_MODULE_ID,
  QUIZ_GENERATION_PROMPT_VERSION,
} from "@helpmytask/ai";
import {
  enforceRateLimit,
  generateQuizSchema,
  NotFoundError,
  submitQuizAttemptSchema,
  ValidationError,
} from "@helpmytask/core";
import {
  and,
  asc,
  desc,
  documents,
  eq,
  generatedContents,
  generatedContentSources,
  getDb,
  inArray,
  isNull,
  mediaJobs,
  quizAnswers,
  quizAttempts,
  quizQuestions,
  quizzes,
} from "@helpmytask/db";
import { z } from "zod";
import { dispatchBackgroundEvent } from "@/lib/local-pipeline";
import {
  requireSession,
  requireWorkspaceAccess,
  withApiHandler,
} from "@/lib/api-handler";
import { assertQuotaAvailable } from "@/lib/quota";

const openAnswerGradeSchema = z.object({
  score: z.number().min(0).max(1),
  isCorrect: z.boolean(),
  feedback: z.string(),
});

async function gradeSingleAnswer(params: {
  questionType: string;
  prompt: string;
  correctAnswer: string;
  userAnswer: string;
}): Promise<{ isCorrect: boolean; score: number; feedback: string }> {
  const userClean = params.userAnswer.trim();
  const expectedClean = params.correctAnswer.trim();

  if (!userClean) {
    return {
      isCorrect: false,
      score: 0,
      feedback: "No answer submitted.",
    };
  }

  if (
    params.questionType === "mcq" ||
    params.questionType === "true_false"
  ) {
    const isCorrect =
      userClean.toLowerCase() === expectedClean.toLowerCase();
    return {
      isCorrect,
      score: isCorrect ? 1 : 0,
      feedback: isCorrect
        ? "Correct."
        : `Expected answer: ${expectedClean}`,
    };
  }

  // Open-ended grading (short_answer, essay, scenario):
  if (process.env.GEMINI_API_KEY?.trim()) {
    try {
      const llm = new GeminiLlmProvider();
      const { data } = await llm.generateStructured({
        tier: "fast-structured",
        systemPrompt:
          "Grade the student answer semantically against the reference model answer. Credit accurate paraphrasing. Return score (0..1), isCorrect (score >= 0.65), and concise constructive feedback.",
        userPrompt: JSON.stringify({
          question: params.prompt,
          modelAnswer: expectedClean,
          studentAnswer: userClean,
        }),
        schema: openAnswerGradeSchema,
        temperature: 0,
      });
      return data;
    } catch {
      // Fallback below
    }
  }

  const refTokens = new Set(
    expectedClean
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4)
  );
  const userTokens = new Set(
    userClean
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4)
  );

  if (refTokens.size === 0) {
    const exact = userClean.toLowerCase() === expectedClean.toLowerCase();
    return {
      isCorrect: exact,
      score: exact ? 1 : 0,
      feedback: exact ? "Matches expected answer." : `Model answer: ${expectedClean}`,
    };
  }

  let hits = 0;
  for (const tok of refTokens) {
    if (userTokens.has(tok)) hits += 1;
  }
  const score = Math.min(1, Number((hits / Math.min(refTokens.size, 6)).toFixed(2)));
  const isCorrect = score >= 0.6;
  return {
    isCorrect,
    score,
    feedback: isCorrect
      ? "Key concepts covered."
      : `Review the model answer: ${expectedClean}`,
  };
}

export const GET = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const quizId = url.searchParams.get("quizId");
  const workspaceId = url.searchParams.get("workspaceId");
  const db = getDb();

  if (quizId) {
    if (!z.string().uuid().safeParse(quizId).success) {
      throw new ValidationError("Invalid quiz ID");
    }

    const [row] = await db
      .select({
        quiz: quizzes,
        content: generatedContents,
      })
      .from(quizzes)
      .innerJoin(
        generatedContents,
        eq(generatedContents.id, quizzes.generatedContentId)
      )
      .where(eq(quizzes.id, quizId))
      .limit(1);

    if (!row) throw new NotFoundError("Quiz not found");
    await requireWorkspaceAccess(
      row.content.workspaceId,
      session.user.id,
      "viewer"
    );

    const [questions, attempts] = await Promise.all([
      db
        .select()
        .from(quizQuestions)
        .where(eq(quizQuestions.quizId, quizId))
        .orderBy(asc(quizQuestions.position)),
      db
        .select()
        .from(quizAttempts)
        .where(
          and(
            eq(quizAttempts.quizId, quizId),
            eq(quizAttempts.userId, session.user.id)
          )
        )
        .orderBy(desc(quizAttempts.startedAt))
        .limit(10),
    ]);

    return NextResponse.json({
      quiz: {
        id: row.quiz.id,
        generatedContentId: row.content.id,
        workspaceId: row.content.workspaceId,
        title: row.content.title,
        language: row.content.language,
        status: row.content.status,
        questionCount: questions.length,
        timeLimitSec: row.quiz.timeLimitSec,
        createdAt: row.quiz.createdAt.toISOString(),
      },
      questions: questions.map((q) => ({
        id: q.id,
        questionType: q.questionType,
        prompt: q.prompt,
        options: q.optionsJson,
        difficulty: q.difficulty,
        topic: q.topic,
        learningObjective: q.learningObjective,
        sourceDocumentId: q.sourceDocumentId,
        sourcePage: q.sourcePage,
      })),
      attempts: attempts.map((a) => ({
        ...a,
        startedAt: a.startedAt.toISOString(),
        completedAt: a.completedAt ? a.completedAt.toISOString() : null,
      })),
    });
  }

  if (!workspaceId || !z.string().uuid().safeParse(workspaceId).success) {
    throw new ValidationError("workspaceId or quizId is required");
  }

  await requireWorkspaceAccess(workspaceId, session.user.id, "viewer");

  const items = await db
    .select({
      id: quizzes.id,
      generatedContentId: generatedContents.id,
      title: generatedContents.title,
      language: generatedContents.language,
      status: generatedContents.status,
      questionCount: quizzes.questionCount,
      timeLimitSec: quizzes.timeLimitSec,
      createdAt: quizzes.createdAt,
    })
    .from(quizzes)
    .innerJoin(
      generatedContents,
      eq(generatedContents.id, quizzes.generatedContentId)
    )
    .where(eq(generatedContents.workspaceId, workspaceId))
    .orderBy(desc(quizzes.createdAt))
    .limit(50);

  return NextResponse.json({
    items: items.map((q) => ({
      ...q,
      createdAt: q.createdAt.toISOString(),
    })),
  });
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  await enforceRateLimit(`quizzes:write:${session.user.id}`, 30, 60_000);

  const raw = await req.json().catch(() => null);
  if (!raw || typeof raw !== "object") {
    throw new ValidationError("Invalid JSON body");
  }

  const db = getDb();

  // Branch 1: Submit quiz attempt & grade
  if ("quizId" in raw && "answers" in raw) {
    const input = submitQuizAttemptSchema.parse(raw);

    const [row] = await db
      .select({
        quiz: quizzes,
        content: generatedContents,
      })
      .from(quizzes)
      .innerJoin(
        generatedContents,
        eq(generatedContents.id, quizzes.generatedContentId)
      )
      .where(eq(quizzes.id, input.quizId))
      .limit(1);

    if (!row) throw new NotFoundError("Quiz not found");
    await requireWorkspaceAccess(
      row.content.workspaceId,
      session.user.id,
      "viewer"
    );

    const questions = await db
      .select()
      .from(quizQuestions)
      .where(eq(quizQuestions.quizId, input.quizId));

    const answerMap = new Map(
      input.answers.map((a) => [a.questionId, a.userAnswer])
    );

    const gradedResults = [];
    let totalScore = 0;

    for (const q of questions) {
      const userAnswer = answerMap.get(q.id) ?? "";
      const graded = await gradeSingleAnswer({
        questionType: q.questionType,
        prompt: q.prompt,
        correctAnswer: q.correctAnswer,
        userAnswer,
      });
      totalScore += graded.score;
      gradedResults.push({
        questionId: q.id,
        userAnswer,
        isCorrect: graded.isCorrect,
        score: graded.score,
        feedback: graded.feedback,
        correctAnswer: q.correctAnswer,
        explanation: q.explanation,
        sourceDocumentId: q.sourceDocumentId,
        sourcePage: q.sourcePage,
      });
    }

    const scorePct =
      questions.length > 0
        ? Number(((totalScore / questions.length) * 100).toFixed(1))
        : 0;

    const [attempt] = await db
      .insert(quizAttempts)
      .values({
        quizId: input.quizId,
        userId: session.user.id,
        status: "graded",
        scorePct,
        completedAt: new Date(),
      })
      .returning();

    if (!attempt) throw new Error("Failed recording quiz attempt");

    if (gradedResults.length > 0) {
      await db.insert(quizAnswers).values(
        gradedResults.map((r) => ({
          attemptId: attempt.id,
          questionId: r.questionId,
          userAnswer: r.userAnswer,
          isCorrect: r.isCorrect,
          score: r.score,
          feedback: r.feedback,
        }))
      );
    }

    return NextResponse.json(
      {
        attempt: {
          id: attempt.id,
          scorePct,
          completedAt: attempt.completedAt?.toISOString(),
        },
        results: gradedResults,
      },
      { status: 201 }
    );
  }

  // Branch 2: Generate new Quiz via Inngest
  const input = generateQuizSchema.parse(raw);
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

  const promptVersion = `${QUIZ_GENERATION_MODULE_ID}@${QUIZ_GENERATION_PROMPT_VERSION}`;
  const jobId = randomUUID();

  const created = await db.transaction(async (tx) => {
    const [content] = await tx
      .insert(generatedContents)
      .values({
        workspaceId: input.workspaceId,
        createdBy: session.user.id,
        kind: "quiz",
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

    const [quizRow] = await tx
      .insert(quizzes)
      .values({
        generatedContentId: content.id,
        questionCount: 0,
        timeLimitSec: input.timeLimitSec ?? null,
      })
      .returning();

    if (!quizRow) throw new Error("Failed creating quizzes row");

    await tx.insert(mediaJobs).values({
      id: jobId,
      workspaceId: input.workspaceId,
      userId: session.user.id,
      generatedContentId: content.id,
      jobType: "quiz-generation",
      idempotencyKey: `quiz:${content.id}`,
      status: "queued",
      progressPct: 0,
      currentStep: "queued",
    });

    return { content, quizRow };
  });

  await dispatchBackgroundEvent({
    name: "study/quiz.requested",
    data: {
      generatedContentId: created.content.id,
      quizId: created.quizRow.id,
      mediaJobId: jobId,
      workspaceId: input.workspaceId,
      userId: session.user.id,
      documentIds: [...new Set(input.documentIds)],
      language: input.language,
      questionCount: input.questionCount,
      questionTypes: input.questionTypes,
      difficulty: input.difficulty,
    },
  });

  return NextResponse.json(
    {
      quizId: created.quizRow.id,
      generatedContentId: created.content.id,
      jobId,
      status: "generating",
    },
    { status: 202 }
  );
});

export const DELETE = withApiHandler(async (req: Request) => {
  const session = await requireSession();
  const url = new URL(req.url);
  const quizId = url.searchParams.get("quizId");
  if (!quizId || !z.string().uuid().safeParse(quizId).success) {
    throw new ValidationError("Valid quizId is required");
  }

  const db = getDb();
  const [row] = await db
    .select({
      quiz: quizzes,
      content: generatedContents,
    })
    .from(quizzes)
    .innerJoin(
      generatedContents,
      eq(generatedContents.id, quizzes.generatedContentId)
    )
    .where(eq(quizzes.id, quizId))
    .limit(1);

  if (!row) throw new NotFoundError("Quiz not found");
  await requireWorkspaceAccess(
    row.content.workspaceId,
    session.user.id,
    "editor"
  );

  await db
    .delete(generatedContents)
    .where(eq(generatedContents.id, row.content.id));

  return NextResponse.json({ deleted: true, quizId });
});
