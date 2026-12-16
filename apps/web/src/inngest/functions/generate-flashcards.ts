import {
  buildFlashcardGenerationPrompt,
  FLASHCARD_GENERATION_MODULE_ID,
  GeminiLlmProvider,
  sanitizeAndDeduplicateFlashcards,
} from "@helpmytask/ai";
import {
  and,
  asc,
  documentChunks,
  documents,
  eq,
  flashcards,
  flashcardSets,
  generatedContents,
  getDb,
  inArray,
  isNull,
  mediaJobs,
  usageRecords,
} from "@helpmytask/db";
import { inngest } from "../client";
import { synthesizeSharedKnowledge } from "@/lib/knowledge-service";

export const generateFlashcardsFunction = inngest.createFunction(
  {
    id: "flashcard-generation",
    retries: 2,
    concurrency: { limit: 3, key: "event.data.workspaceId" },
    triggers: [{ event: "study/flashcards.requested" }],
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
      flashcardSetId,
      mediaJobId,
      workspaceId,
      userId,
      documentIds,
      language,
      cardCount,
      cardTypes,
      difficulty,
    } = event.data as {
      generatedContentId: string;
      flashcardSetId: string;
      mediaJobId: string;
      workspaceId: string;
      userId: string;
      documentIds: string[];
      language: "en" | "id";
      cardCount: number;
      cardTypes: string[];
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
        throw new Error("No valid source documents found for flashcard set");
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

    const savedCount = await step.run("generate-and-save-cards", async () => {
      const db = getDb();
      await db
        .update(mediaJobs)
        .set({ progressPct: 55, currentStep: "generating_cards" })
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
        .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex))
        .limit(100);

      const prompt = buildFlashcardGenerationPrompt({
        language,
        cardCount,
        cardTypes,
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
        tier: "fast-structured",
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.userPrompt,
        schema: prompt.schema,
        temperature: 0.25,
      });

      const cleanCards = sanitizeAndDeduplicateFlashcards(
        generated.data.cards,
        docs.map((d) => ({ documentId: d.id, pageCount: d.pageCount ?? 1 }))
      ).slice(0, cardCount);

      await db
        .delete(flashcards)
        .where(eq(flashcards.flashcardSetId, flashcardSetId));

      if (cleanCards.length > 0) {
        await db.insert(flashcards).values(
          cleanCards.map((card, index) => ({
            flashcardSetId,
            userId,
            cardType: card.cardType,
            front: card.front,
            back: card.back,
            explanation: card.explanation,
            difficulty: card.difficulty,
            topic: card.topic,
            learningObjective: card.learningObjective,
            sourceDocumentId: card.sourceDocumentId,
            sourcePage: card.sourcePage,
            position: index,
          }))
        );
      }

      await Promise.all([
        db
          .update(flashcardSets)
          .set({ cardCount: cleanCards.length, updatedAt: new Date() })
          .where(eq(flashcardSets.id, flashcardSetId)),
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
          metadata: { module: FLASHCARD_GENERATION_MODULE_ID, flashcardSetId },
        });
      }

      return cleanCards.length;
    });

    return { flashcardSetId, cardCount: savedCount };
  }
);
