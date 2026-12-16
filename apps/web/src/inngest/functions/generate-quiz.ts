import {
  buildQuizGenerationPrompt,
  GeminiLlmProvider,
  QUIZ_GENERATION_MODULE_ID,
  sanitizeAndDeduplicateQuizQuestions,
} from "@helpmytask/ai";
import {
  and,
  asc,
  documentChunks,
  documents,
  eq,
  generatedContents,
  getDb,
  inArray,
  isNull,
  mediaJobs,
  quizQuestions,
  quizzes,
  usageRecords,
} from "@helpmytask/db";
import { inngest } from "../client";
import { synthesizeSharedKnowledge } from "@/lib/knowledge-service";

export const generateQuizFunction = inngest.createFunction(
  {
    id: "quiz-generation",
    retries: 2,
    concurrency: { limit: 3, key: "event.data.workspaceId" },
    triggers: [{ event: "study/quiz.requested" }],
    onFailure: async ({ event, error }) => {
      const data = event.data.event.data as {
        generatedContentId: string;
        mediaJobId: string;
      };
      const db = getDb();
      await Promise.all([
        db
          .update(generatedContents)
          .set({ status: "failed", updatedAt: new Date() })
          .where(eq(generatedContents.id, data.generatedContentId)),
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
      generatedContentId,
      quizId,
      mediaJobId,
      workspaceId,
      userId,
      documentIds,
      language,
      questionCount,
      questionTypes,
      difficulty,
    } = event.data as {
      generatedContentId: string;
      quizId: string;
      mediaJobId: string;
      workspaceId: string;
      userId: string;
      documentIds: string[];
      language: "en" | "id";
      questionCount: number;
      questionTypes: string[];
      difficulty: string;
    };

    const docs = await step.run("verify-sources-and-start", async () => {
      const db = getDb();
      const docRows = await db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.workspaceId, workspaceId),
            inArray(documents.id, documentIds),
            isNull(documents.deletedAt)
          )
        );

      if (docRows.length === 0) {
        throw new Error("No valid source documents found for quiz");
      }

      await db
        .update(mediaJobs)
        .set({
          status: "running",
          progressPct: 20,
          currentStep: "loading_shared_knowledge",
          startedAt: new Date(),
        })
        .where(eq(mediaJobs.id, mediaJobId));

      return docRows;
    });

    const knowledge = await step.run("load-shared-knowledge", async () => {
      return synthesizeSharedKnowledge({
        workspaceId,
        userId,
        documentIds,
        language,
      });
    });

    const savedCount = await step.run(
      "generate-and-save-questions",
      async () => {
        const db = getDb();
        await db
          .update(mediaJobs)
          .set({ progressPct: 55, currentStep: "generating_questions" })
          .where(eq(mediaJobs.id, mediaJobId));

        const chunks = await db
          .select({
            documentId: documentChunks.documentId,
            pageStart: documentChunks.pageStart,
            sectionHeading: documentChunks.sectionHeading,
            content: documentChunks.content,
          })
          .from(documentChunks)
          .where(inArray(documentChunks.documentId, documentIds))
          .orderBy(
            asc(documentChunks.documentId),
            asc(documentChunks.chunkIndex)
          )
          .limit(100);

        const prompt = buildQuizGenerationPrompt({
          language,
          questionCount,
          questionTypes,
          difficulty,
          sharedKnowledge: knowledge.knowledge,
          sourceChunks: chunks.map((c) => ({
            documentId: c.documentId,
            pageNumber: c.pageStart,
            heading: c.sectionHeading ?? undefined,
            text: c.content,
          })),
        });

        const llm = new GeminiLlmProvider();
        const generated = await llm.generateStructured({
          tier: "deep-reasoning",
          systemPrompt: prompt.systemPrompt,
          userPrompt: prompt.userPrompt,
          schema: prompt.schema,
          temperature: 0.2,
        });

        const cleanQuestions = sanitizeAndDeduplicateQuizQuestions(
          generated.data.questions,
          docs.map((d) => ({ documentId: d.id, pageCount: d.pageCount ?? 1 })),
          language
        ).slice(0, questionCount);

        await db
          .delete(quizQuestions)
          .where(eq(quizQuestions.quizId, quizId));

        if (cleanQuestions.length > 0) {
          await db.insert(quizQuestions).values(
            cleanQuestions.map((q, index) => ({
              quizId,
              questionType: q.questionType,
              prompt: q.prompt,
              optionsJson: q.options,
              correctAnswer: q.correctAnswer,
              explanation: q.explanation,
              difficulty: q.difficulty,
              topic: q.topic,
              learningObjective: q.learningObjective,
              sourceDocumentId: q.sourceDocumentId,
              sourcePage: q.sourcePage,
              position: index,
            }))
          );
        }

        await Promise.all([
          db
            .update(quizzes)
            .set({
              questionCount: cleanQuestions.length,
              updatedAt: new Date(),
            })
            .where(eq(quizzes.id, quizId)),
          db
            .update(generatedContents)
            .set({
              status: "ready",
              modelId: generated.modelId,
              updatedAt: new Date(),
            })
            .where(eq(generatedContents.id, generatedContentId)),
          db
            .update(mediaJobs)
            .set({
              status: "succeeded",
              progressPct: 100,
              currentStep: "completed",
              completedAt: new Date(),
            })
            .where(eq(mediaJobs.id, mediaJobId)),
        ]);

        const totalTokens =
          generated.usage.inputTokens + generated.usage.outputTokens;
        if (totalTokens > 0) {
          await db.insert(usageRecords).values({
            userId,
            workspaceId,
            jobId: mediaJobId,
            category: "llm_tokens",
            provider: llm.providerId,
            modelId: generated.modelId,
            units: totalTokens,
            metadata: { module: QUIZ_GENERATION_MODULE_ID, quizId },
          });
        }

        return cleanQuestions.length;
      }
    );

    return { quizId, questionCount: savedCount };
  }
);
