import {
  generatedQuizOutputSchema,
  type SharedKnowledgeRepresentation,
} from "@helpmytask/core";
import { z } from "zod";
import { buildPromptEnvelope } from "../envelope";
import type { DocumentPageBounds } from "../citations";
import { normalizePromptKey } from "./flashcard-generation";

export const QUIZ_GENERATION_MODULE_ID = "quiz-generation";
export const QUIZ_GENERATION_PROMPT_VERSION = "1.0.0";

export type GeneratedQuizQuestionItem = z.infer<
  typeof generatedQuizOutputSchema
>["questions"][number];

export function buildQuizGenerationPrompt(params: {
  language: "en" | "id";
  questionCount: number;
  questionTypes: string[];
  difficulty: string;
  sharedKnowledge: SharedKnowledgeRepresentation;
  sourceChunks: Array<{
    documentId: string;
    pageNumber: number;
    heading?: string;
    text: string;
  }>;
}) {
  const roleInstruction = [
    "You are an academic assessment author for HelpMyTask.",
    "Generate rigorous, unambiguous quiz questions strictly grounded in the provided Shared Knowledge and source chunks.",
    "Requirements:",
    `- Produce up to ${params.questionCount} distinct questions across types: ${params.questionTypes.join(", ")}.`,
    `- Difficulty target: ${params.difficulty}.`,
    `- Language: ${params.language === "id" ? "Bahasa Indonesia" : "English"}.`,
    "- For 'mcq', provide exactly 4 plausible options in `options` and set `correctAnswer` to match one option verbatim.",
    `- For 'true_false', set \`options\` to ${
      params.language === "id" ? '["Benar", "Salah"]' : '["True", "False"]'
    } and \`correctAnswer\` to match one option.`,
    "- For 'short_answer', 'essay', and 'scenario', set `options` to null and provide a clear model answer in `correctAnswer`.",
    "- Every question MUST include `explanation`, `difficulty`, `topic`, `learningObjective`, `sourceDocumentId`, and `sourcePage`.",
    "- Avoid duplicate, trick, or ambiguous questions. Never fabricate citations.",
  ].join("\n");

  const envelope = buildPromptEnvelope({
    moduleId: QUIZ_GENERATION_MODULE_ID,
    promptVersion: QUIZ_GENERATION_PROMPT_VERSION,
    roleInstruction,
    userConfig: {
      language: params.language,
      questionCount: params.questionCount,
      questionTypes: params.questionTypes,
      difficulty: params.difficulty,
      sharedKnowledgeSummary: {
        executiveSummary: params.sharedKnowledge.executiveSummary,
        mainTopics: params.sharedKnowledge.mainTopics,
        keyConcepts: params.sharedKnowledge.keyConcepts,
        processesAndSequences: params.sharedKnowledge.processesAndSequences,
        importantNumbersAndFacts:
          params.sharedKnowledge.importantNumbersAndFacts,
      },
    },
    sourceChunks: params.sourceChunks,
  });

  return {
    ...envelope,
    schema: generatedQuizOutputSchema,
    promptVersion: `${QUIZ_GENERATION_MODULE_ID}@${QUIZ_GENERATION_PROMPT_VERSION}`,
  };
}

export function sanitizeAndDeduplicateQuizQuestions(
  questions: GeneratedQuizQuestionItem[],
  allowedDocuments: DocumentPageBounds[],
  language: "en" | "id"
): GeneratedQuizQuestionItem[] {
  const boundsMap = new Map<string, number>();
  for (const d of allowedDocuments) {
    boundsMap.set(d.documentId, Math.max(1, d.pageCount));
  }

  const seenPrompts = new Set<string>();
  const valid: GeneratedQuizQuestionItem[] = [];

  for (const q of questions) {
    const maxPage = boundsMap.get(q.sourceDocumentId);
    if (!maxPage || q.sourcePage < 1 || q.sourcePage > maxPage) {
      continue;
    }

    const key = normalizePromptKey(q.prompt);
    if (!key || seenPrompts.has(key)) continue;

    if (q.questionType === "mcq") {
      const opts = (q.options ?? []).map((o) => o.trim()).filter(Boolean);
      const uniqueOpts = [...new Set(opts)];
      if (uniqueOpts.length < 2) continue;
      if (!uniqueOpts.includes(q.correctAnswer.trim())) {
        uniqueOpts[0] = q.correctAnswer.trim();
      }
      seenPrompts.add(key);
      valid.push({ ...q, options: uniqueOpts });
      continue;
    }

    if (q.questionType === "true_false") {
      const tfOptions =
        language === "id" ? ["Benar", "Salah"] : ["True", "False"];
      const normalizedAns = q.correctAnswer.toLowerCase();
      const canonical =
        normalizedAns.includes("false") || normalizedAns.includes("salah")
          ? tfOptions[1]!
          : tfOptions[0]!;
      seenPrompts.add(key);
      valid.push({ ...q, options: tfOptions, correctAnswer: canonical });
      continue;
    }

    seenPrompts.add(key);
    valid.push({ ...q, options: null });
  }

  return valid;
}
