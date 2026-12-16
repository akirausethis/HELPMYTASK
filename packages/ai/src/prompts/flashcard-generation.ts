import {
  generatedFlashcardOutputSchema,
  type SharedKnowledgeRepresentation,
} from "@helpmytask/core";
import { z } from "zod";
import { buildPromptEnvelope } from "../envelope";
import type { DocumentPageBounds } from "../citations";

export const FLASHCARD_GENERATION_MODULE_ID = "flashcard-generation";
export const FLASHCARD_GENERATION_PROMPT_VERSION = "1.0.0";

export type GeneratedFlashcardItem = z.infer<
  typeof generatedFlashcardOutputSchema
>["cards"][number];

export function normalizePromptKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildFlashcardGenerationPrompt(params: {
  language: "en" | "id";
  cardCount: number;
  cardTypes: string[];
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
    "You are an expert academic flashcard designer for HelpMyTask.",
    "Generate high-utility, unambiguous flashcards strictly grounded in the provided Shared Knowledge and source chunks.",
    "Requirements:",
    `- Produce up to ${params.cardCount} distinct cards across requested types: ${params.cardTypes.join(", ")}.`,
    `- Difficulty distribution: ${params.difficulty}.`,
    `- Output language: ${params.language === "id" ? "Bahasa Indonesia" : "English"}.`,
    "- Every card MUST include: cardType, front, back, explanation, difficulty, topic, learningObjective, sourceDocumentId, and sourcePage.",
    "- Every card MUST test a single clear concept or relationship without duplicate or ambiguous phrasing.",
    "- Cite ONLY valid `sourceDocumentId` and `sourcePage` values from the provided context. Never invent facts.",
  ].join("\n");

  const envelope = buildPromptEnvelope({
    moduleId: FLASHCARD_GENERATION_MODULE_ID,
    promptVersion: FLASHCARD_GENERATION_PROMPT_VERSION,
    roleInstruction,
    userConfig: {
      language: params.language,
      cardCount: params.cardCount,
      cardTypes: params.cardTypes,
      difficulty: params.difficulty,
      sharedKnowledgeSummary: {
        executiveSummary: params.sharedKnowledge.executiveSummary,
        mainTopics: params.sharedKnowledge.mainTopics,
        keyConcepts: params.sharedKnowledge.keyConcepts,
        conceptRelationships: params.sharedKnowledge.conceptRelationships,
      },
    },
    sourceChunks: params.sourceChunks,
  });

  return {
    ...envelope,
    schema: generatedFlashcardOutputSchema,
    promptVersion: `${FLASHCARD_GENERATION_MODULE_ID}@${FLASHCARD_GENERATION_PROMPT_VERSION}`,
  };
}

export function sanitizeAndDeduplicateFlashcards(
  cards: GeneratedFlashcardItem[],
  allowedDocuments: DocumentPageBounds[]
): GeneratedFlashcardItem[] {
  const boundsMap = new Map<string, number>();
  for (const d of allowedDocuments) {
    boundsMap.set(d.documentId, Math.max(1, d.pageCount));
  }

  const seenFronts = new Set<string>();
  const valid: GeneratedFlashcardItem[] = [];

  for (const card of cards) {
    const maxPage = boundsMap.get(card.sourceDocumentId);
    if (!maxPage || card.sourcePage < 1 || card.sourcePage > maxPage) {
      continue;
    }

    const key = normalizePromptKey(card.front);
    if (!key || seenFronts.has(key)) continue;

    seenFronts.add(key);
    valid.push(card);
  }

  return valid;
}
