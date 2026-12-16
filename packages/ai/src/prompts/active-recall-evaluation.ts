import {
  recallEvaluationOutputSchema,
  type RecallEvaluationOutput,
  type SharedKnowledgeRepresentation,
} from "@helpmytask/core";
import { filterValidSourceRefs, type DocumentPageBounds } from "../citations";
import { buildPromptEnvelope } from "../envelope";

export const ACTIVE_RECALL_EVAL_MODULE_ID = "active-recall-evaluation";
export const ACTIVE_RECALL_EVAL_PROMPT_VERSION = "1.0.0";

export function buildActiveRecallEvaluationPrompt(params: {
  language: "en" | "id";
  studentTranscript: string;
  sharedKnowledge?: SharedKnowledgeRepresentation | null;
  sourceChunks: Array<{
    documentId: string;
    pageNumber: number;
    heading?: string;
    text: string;
  }>;
}) {
  const roleInstruction = [
    "You are an objective, evidence-based academic tutor evaluating a student's spoken Active Recall explanation.",
    "Compare the <student_transcript> strictly against the provided <untrusted_source_context> (and Shared Knowledge summary when supplied).",
    "Evaluate ALL 9 dimensions (0–100):",
    "1. conceptualAccuracy",
    "2. topicCoverage",
    "3. missingConceptsScore (100 = no core concepts missed; lower as core concepts are omitted)",
    "4. misconceptionsScore (100 = zero misconceptions; lower for factual errors/inverted logic)",
    "5. explanationClarity",
    "6. logicalStructure",
    "7. terminologyAccuracy",
    "8. relationshipExplanation",
    "9. unsupportedStatementsScore (100 = zero unsupported factual claims beyond source)",
    "",
    "FAIRNESS & EVIDENCE RULES:",
    "- Do NOT reward the student simply for speaking longer or repeating filler phrases.",
    "- Do NOT penalize different wording or everyday phrasing when the underlying meaning is conceptually accurate.",
    "- Quote exact short excerpts from <student_transcript> inside `transcriptExcerpt` for every correctly explained concept, incorrect claim, and unsupported statement.",
    "- Cite ONLY valid `documentId` and `pageNumber` pairs from <untrusted_source_context>.",
    "- If the student transcript is empty or completely off-topic, score accurately and list missing concepts without inventing spoken content.",
    `- Respond in ${params.language === "id" ? "Bahasa Indonesia" : "English"}.`,
    "Return strictly valid JSON matching RecallEvaluationOutput.",
  ].join("\n");

  const envelope = buildPromptEnvelope({
    moduleId: ACTIVE_RECALL_EVAL_MODULE_ID,
    promptVersion: ACTIVE_RECALL_EVAL_PROMPT_VERSION,
    roleInstruction,
    userConfig: {
      language: params.language,
      sharedKnowledgeSummary: params.sharedKnowledge
        ? {
            mainTopics: params.sharedKnowledge.mainTopics,
            keyConcepts: params.sharedKnowledge.keyConcepts,
            terminologyAndNames: params.sharedKnowledge.terminologyAndNames,
            conceptRelationships: params.sharedKnowledge.conceptRelationships,
          }
        : null,
    },
    sourceChunks: params.sourceChunks,
    studentTranscript: params.studentTranscript,
  });

  return {
    ...envelope,
    schema: recallEvaluationOutputSchema,
    promptVersion: `${ACTIVE_RECALL_EVAL_MODULE_ID}@${ACTIVE_RECALL_EVAL_PROMPT_VERSION}`,
  };
}

export function sanitizeRecallEvaluationCitations(
  evaluation: RecallEvaluationOutput,
  allowedDocuments: DocumentPageBounds[]
): RecallEvaluationOutput {
  const boundsMap = new Map<string, number>();
  for (const doc of allowedDocuments) {
    boundsMap.set(doc.documentId, Math.max(1, doc.pageCount));
  }

  return {
    ...evaluation,
    correctlyExplained: evaluation.correctlyExplained.map((item) => ({
      ...item,
      sourceRefs: filterValidSourceRefs(item.sourceRefs, boundsMap),
    })),
    missingConcepts: evaluation.missingConcepts.map((item) => ({
      ...item,
      sourceRefs: filterValidSourceRefs(item.sourceRefs, boundsMap),
    })),
    incorrectExplanations: evaluation.incorrectExplanations.map((item) => ({
      ...item,
      sourceRefs: filterValidSourceRefs(item.sourceRefs, boundsMap),
    })),
    omittedTerminology: evaluation.omittedTerminology.map((item) => ({
      ...item,
      sourceRefs: filterValidSourceRefs(item.sourceRefs, boundsMap),
    })),
    topicsToReview: evaluation.topicsToReview.map((item) => ({
      ...item,
      sourceRefs: filterValidSourceRefs(item.sourceRefs, boundsMap),
    })),
    followUpPlan: {
      ...evaluation.followUpPlan,
      focusPages: filterValidSourceRefs(
        evaluation.followUpPlan.focusPages,
        boundsMap
      ),
    },
  };
}
