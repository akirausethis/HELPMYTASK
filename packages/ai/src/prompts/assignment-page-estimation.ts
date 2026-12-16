import { z } from "zod";
import type { SharedKnowledgeRepresentation } from "@helpmytask/core";
import { buildPromptEnvelope } from "../envelope";

export const ASSIGNMENT_PAGE_ESTIMATION_MODULE_ID = "assignment-page-estimation";
export const ASSIGNMENT_PAGE_ESTIMATION_PROMPT_VERSION = "1.0.0";

export const pageAdjustmentPlanSchema = z.object({
  statusAssessment: z.string(),
  substantiveRecommendations: z.array(
    z.object({
      targetSection: z.string(),
      action: z.enum(["expand", "shorten", "split"]),
      reason: z.string(),
      suggestedSourcePages: z.array(z.number().int().min(1)),
    })
  ),
});

export function buildAssignmentPageEstimationPrompt(params: {
  language: "en" | "id";
  estimatedPages: number;
  minPages: number;
  maxPages: number;
  remainingWordsNeeded: number;
  currentSections: Array<{ heading: string; wordCount: number }>;
  sharedKnowledge: SharedKnowledgeRepresentation;
}) {
  const envelope = buildPromptEnvelope({
    moduleId: ASSIGNMENT_PAGE_ESTIMATION_MODULE_ID,
    promptVersion: ASSIGNMENT_PAGE_ESTIMATION_PROMPT_VERSION,
    roleInstruction: [
      "You are an academic planning advisor for HelpMyTask.",
      "Review the deterministic handwritten page estimate and suggest ONLY substantive, source-backed ways to align the draft with target page bounds—never suggest fluff or repetition.",
      `Output language: ${params.language === "id" ? "Bahasa Indonesia" : "English"}.`,
    ].join("\n"),
    userConfig: {
      estimatedPages: params.estimatedPages,
      minPages: params.minPages,
      maxPages: params.maxPages,
      remainingWordsNeeded: params.remainingWordsNeeded,
      currentSections: params.currentSections,
      availableTopics: params.sharedKnowledge.mainTopics,
    },
    sourceChunks: [],
  });

  return {
    ...envelope,
    schema: pageAdjustmentPlanSchema,
    promptVersion: `${ASSIGNMENT_PAGE_ESTIMATION_MODULE_ID}@${ASSIGNMENT_PAGE_ESTIMATION_PROMPT_VERSION}`,
  };
}
