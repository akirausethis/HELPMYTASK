import {
  buildVisualStoryboardPrompt,
  GeminiLlmProvider,
  sanitizeStoryboardCitations,
  VISUAL_STORYBOARD_MODULE_ID,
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
  usageRecords,
  visualScenes,
  visualStoryboards,
} from "@helpmytask/db";
import { inngest } from "../client";
import { synthesizeSharedKnowledge } from "@/lib/knowledge-service";

export const generateVisualStoryboardFunction = inngest.createFunction(
  {
    id: "visual-storyboard",
    retries: 2,
    concurrency: { limit: 3, key: "event.data.workspaceId" },
    triggers: [{ event: "visual/storyboard.requested" }],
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
      storyboardId,
      generatedContentId,
      mediaJobId,
      workspaceId,
      userId,
      documentIds,
      config,
    } = event.data as {
      storyboardId: string;
      generatedContentId: string;
      mediaJobId: string;
      workspaceId: string;
      userId: string;
      documentIds: string[];
      config: {
        title: string;
        language: "en" | "id";
        targetDurationSec: number;
        audienceLevel: string;
        visualStyle: string;
        explanationDepth: string;
        narrationStyle: string;
        aspectRatio: string;
      };
    };

    const docs = await step.run("verify-sources", async () => {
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
        throw new Error("No valid source documents found for storyboard");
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
        language: config.language,
      });
    });

    const sceneCount = await step.run("generate-storyboard", async () => {
      const db = getDb();
      await db
        .update(mediaJobs)
        .set({ progressPct: 55, currentStep: "planning_storyboard" })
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

      const prompt = buildVisualStoryboardPrompt({
        ...config,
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
        temperature: 0.25,
      });

      const sanitized = sanitizeStoryboardCitations(
        generated.data,
        docs.map((d) => ({ documentId: d.id, pageCount: d.pageCount ?? 1 }))
      );

      await db
        .delete(visualScenes)
        .where(eq(visualScenes.storyboardId, storyboardId));

      if (sanitized.scenes.length > 0) {
        await db.insert(visualScenes).values(
          sanitized.scenes.map((scene) => ({
            storyboardId,
            sceneIndex: scene.sceneIndex,
            title: scene.title,
            durationSec: scene.durationSec,
            visualPrompt: scene.visualPrompt,
            narrationText: scene.narrationText,
            onScreenText: scene.onScreenText,
            sourceCitationsJson: scene.sourceCitations,
            status: "pending",
          }))
        );
      }

      await Promise.all([
        db
          .update(visualStoryboards)
          .set({
            outlineJson: sanitized.learningOutline,
            characterBibleJson: sanitized.characterAndStyleBible,
            updatedAt: new Date(),
          })
          .where(eq(visualStoryboards.id, storyboardId)),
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
            currentStep: "storyboard_ready",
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
          metadata: { module: VISUAL_STORYBOARD_MODULE_ID, storyboardId },
        });
      }

      return sanitized.scenes.length;
    });

    return { storyboardId, sceneCount };
  }
);
