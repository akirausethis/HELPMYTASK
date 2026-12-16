import {
  ACTIVE_RECALL_EVAL_MODULE_ID,
  ACTIVE_RECALL_EVAL_PROMPT_VERSION,
  buildActiveRecallEvaluationPrompt,
  GeminiLlmProvider,
  sanitizeRecallEvaluationCitations,
} from "@helpmytask/ai";
import {
  and,
  asc,
  documentChunks,
  documents,
  eq,
  getDb,
  gte,
  inArray,
  isNull,
  lte,
  mediaJobs,
  or,
  recallEvaluations,
  recallSessions,
  studySessions,
  transcripts,
  usageRecords,
} from "@helpmytask/db";
import { inngest } from "../client";
import { synthesizeSharedKnowledge } from "@/lib/knowledge-service";

export const recallEvaluationFunction = inngest.createFunction(
  {
    id: "recall-evaluation",
    retries: 2,
    concurrency: { limit: 3, key: "event.data.workspaceId" },
    triggers: [{ event: "recall/evaluation.requested" }],
    onFailure: async ({ event, error }) => {
      const data = event.data.event.data as {
        recallSessionId: string;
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
      transcriptId,
      mediaJobId,
      workspaceId,
      userId,
      language,
    } = event.data as {
      recallSessionId: string;
      studySessionId: string;
      transcriptId: string;
      mediaJobId: string;
      workspaceId: string;
      userId: string;
      language: "en" | "id";
    };

    const context = await step.run("load-study-and-transcript", async () => {
      const db = getDb();
      const [[study], [transcript]] = await Promise.all([
        db
          .select()
          .from(studySessions)
          .where(eq(studySessions.id, studySessionId))
          .limit(1),
        db
          .select()
          .from(transcripts)
          .where(eq(transcripts.id, transcriptId))
          .limit(1),
      ]);

      if (!study || !transcript) {
        throw new Error("Study session or transcript not found");
      }

      await Promise.all([
        db
          .update(recallSessions)
          .set({ status: "evaluating" })
          .where(eq(recallSessions.id, recallSessionId)),
        db
          .update(studySessions)
          .set({ status: "evaluating", updatedAt: new Date() })
          .where(eq(studySessions.id, studySessionId)),
        db
          .update(mediaJobs)
          .set({
            status: "running",
            progressPct: 30,
            currentStep: "evaluating_recall",
            startedAt: new Date(),
          })
          .where(eq(mediaJobs.id, mediaJobId)),
      ]);

      return { study, transcript };
    });

    const evalId = await step.run("evaluate-against-source", async () => {
      const db = getDb();
      const docScopes = context.study.selectedDocumentsJson;
      const docIds = [...new Set(docScopes.map((d) => d.documentId))];

      const docRows = await db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.workspaceId, workspaceId),
            inArray(documents.id, docIds),
            isNull(documents.deletedAt)
          )
        );

      const scopeFilters = docScopes.map((scope) => {
        if (scope.pageStart !== undefined && scope.pageEnd !== undefined) {
          return and(
            eq(documentChunks.documentId, scope.documentId),
            gte(documentChunks.pageEnd, scope.pageStart),
            lte(documentChunks.pageStart, scope.pageEnd)
          );
        }
        return eq(documentChunks.documentId, scope.documentId);
      });

      const chunks = await db
        .select({
          documentId: documentChunks.documentId,
          pageStart: documentChunks.pageStart,
          sectionHeading: documentChunks.sectionHeading,
          content: documentChunks.content,
        })
        .from(documentChunks)
        .where(or(...scopeFilters))
        .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex))
        .limit(120);

      let sharedKnowledge = null;
      try {
        const synthesized = await synthesizeSharedKnowledge({
          workspaceId,
          userId,
          documentIds: docIds,
          language,
        });
        sharedKnowledge = synthesized.knowledge;
      } catch {
        sharedKnowledge = null;
      }

      const studentText =
        context.transcript.editedText?.trim() ||
        context.transcript.verbatimText.trim();

      const prompt = buildActiveRecallEvaluationPrompt({
        language,
        studentTranscript: studentText,
        sharedKnowledge,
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
        temperature: 0.1,
      });

      const sanitized = sanitizeRecallEvaluationCitations(
        generated.data,
        docRows.map((d) => ({
          documentId: d.id,
          pageCount: d.pageCount ?? 1,
        }))
      );

      const promptVersion = `${ACTIVE_RECALL_EVAL_MODULE_ID}@${ACTIVE_RECALL_EVAL_PROMPT_VERSION}`;

      const [savedEval] = await db
        .insert(recallEvaluations)
        .values({
          recallSessionId,
          transcriptId,
          promptVersion,
          modelId: generated.modelId,
          overallScore: sanitized.overallScore,
          rubricScoresJson: sanitized.rubricScores,
          correctlyExplainedJson: sanitized.correctlyExplained,
          missingConceptsJson: sanitized.missingConcepts,
          incorrectExplanationsJson: sanitized.incorrectExplanations,
          omittedTerminologyJson: sanitized.omittedTerminology,
          unsupportedStatementsJson: sanitized.unsupportedStatements,
          suggestedCorrectionsJson: sanitized.suggestedCorrections,
          topicsToReviewJson: sanitized.topicsToReview,
          followUpPlanJson: sanitized.followUpPlan,
        })
        .returning();

      await Promise.all([
        db
          .update(recallSessions)
          .set({ status: "completed", endedAt: new Date() })
          .where(eq(recallSessions.id, recallSessionId)),
        db
          .update(studySessions)
          .set({ status: "completed", updatedAt: new Date() })
          .where(eq(studySessions.id, studySessionId)),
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
          metadata: {
            module: ACTIVE_RECALL_EVAL_MODULE_ID,
            recallSessionId,
            transcriptId,
          },
        });
      }

      return savedEval?.id ?? null;
    });

    return { recallSessionId, evaluationId: evalId };
  }
);
