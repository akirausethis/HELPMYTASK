import {
  ASSIGNMENT_WRITING_MODULE_ID,
  buildAssignmentWritingPrompt,
  GeminiLlmProvider,
  sanitizeAssignmentCitations,
} from "@helpmytask/ai";
import {
  computeHandwritingCapacity,
  estimateAssignmentPages,
  type PageEstimationConfig,
} from "@helpmytask/core";
import {
  and,
  asc,
  assignmentDrafts,
  assignmentRevisions,
  assignments,
  documentChunks,
  documents,
  eq,
  generatedContents,
  getDb,
  inArray,
  isNull,
  mediaJobs,
  usageRecords,
} from "@helpmytask/db";
import { inngest } from "../client";
import { synthesizeSharedKnowledge } from "@/lib/knowledge-service";

export const generateAssignmentFunction = inngest.createFunction(
  {
    id: "assignment-generation",
    retries: 2,
    concurrency: { limit: 3, key: "event.data.workspaceId" },
    triggers: [{ event: "assignment/generate.requested" }],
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
      assignmentId,
      generatedContentId,
      mediaJobId,
      workspaceId,
      userId,
      documentIds,
    } = event.data as {
      assignmentId: string;
      generatedContentId: string;
      mediaJobId: string;
      workspaceId: string;
      userId: string;
      documentIds: string[];
    };

    const ctx = await step.run("load-assignment-and-sources", async () => {
      const db = getDb();
      const [[assignment], docRows] = await Promise.all([
        db
          .select()
          .from(assignments)
          .where(eq(assignments.id, assignmentId))
          .limit(1),
        db
          .select()
          .from(documents)
          .where(
            and(
              eq(documents.workspaceId, workspaceId),
              inArray(documents.id, documentIds),
              isNull(documents.deletedAt)
            )
          ),
      ]);

      if (!assignment || docRows.length === 0) {
        throw new Error("Assignment or source documents not found");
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

      return { assignment, docRows };
    });

    const knowledge = await step.run("load-shared-knowledge", async () => {
      return synthesizeSharedKnowledge({
        workspaceId,
        userId,
        documentIds,
        language: ctx.assignment.language,
      });
    });

    const savedDraftId = await step.run(
      "generate-grounded-assignment",
      async () => {
        const db = getDb();
        await db
          .update(mediaJobs)
          .set({ progressPct: 55, currentStep: "drafting_sections" })
          .where(eq(mediaJobs.id, mediaJobId));

        const estConfig = ctx.assignment
          .estimationConfigJson as unknown as PageEstimationConfig;
        const capacity = computeHandwritingCapacity(estConfig);
        const targetMinWords = Math.round(
          ctx.assignment.minPages * capacity.estimatedWordsPerPage
        );
        const targetMaxWords = Math.round(
          ctx.assignment.maxPages * capacity.estimatedWordsPerPage
        );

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
          .limit(130);

        const prompt = buildAssignmentWritingPrompt({
          title: ctx.assignment.title,
          language: ctx.assignment.language,
          targetMinWords,
          targetMaxWords,
          academicTone: ctx.assignment.academicTone,
          explanationDepth: ctx.assignment.explanationDepth,
          requiredSections: ctx.assignment.requiredSectionsJson,
          citationStyle: ctx.assignment.citationStyle,
          lecturerRequirements: ctx.assignment.lecturerRequirements ?? "",
          documentsMeta: ctx.docRows.map((d) => ({
            documentId: d.id,
            title: d.title,
          })),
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

        const sanitized = sanitizeAssignmentCitations(
          generated.data,
          ctx.docRows.map((d) => ({
            documentId: d.id,
            pageCount: d.pageCount ?? 1,
          }))
        );

        const estimation = estimateAssignmentPages({
          title: ctx.assignment.title,
          sections: sanitized.sections,
          references: sanitized.references,
          config: estConfig,
          minPages: ctx.assignment.minPages,
          maxPages: ctx.assignment.maxPages,
        });

        await db
          .update(assignmentDrafts)
          .set({ isCurrent: false })
          .where(eq(assignmentDrafts.assignmentId, assignmentId));

        const [draft] = await db
          .insert(assignmentDrafts)
          .values({
            assignmentId,
            version: 1,
            sectionsJson: sanitized.sections,
            referencesJson: sanitized.references,
            wordCount: estimation.wordCount,
            estimatedWordsPerPage: estimation.estimatedWordsPerPage,
            estimatedPages: estimation.estimatedPages,
            remainingWordsNeeded: estimation.remainingWordsNeeded,
            isCurrent: true,
          })
          .returning();

        if (!draft) throw new Error("Failed saving assignment draft");

        await db.insert(assignmentRevisions).values({
          assignmentDraftId: draft.id,
          revisionNumber: 1,
          actionType: "initial_generate",
          diffSummary:
            sanitized.contentGaps.length > 0
              ? `Generated with ${sanitized.contentGaps.length} source coverage note(s).`
              : "Initial source-grounded academic draft.",
          snapshotJson: {
            sections: sanitized.sections,
            references: sanitized.references,
            contentGaps: sanitized.contentGaps,
          },
          estimatedPages: estimation.estimatedPages,
        });

        await Promise.all([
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
            metadata: { module: ASSIGNMENT_WRITING_MODULE_ID, assignmentId },
          });
        }

        return draft.id;
      }
    );

    return { assignmentId, draftId: savedDraftId };
  }
);
