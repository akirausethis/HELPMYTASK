import {
  sharedKnowledgeSchema,
  type SharedKnowledgeRepresentation,
} from "@helpmytask/core";
import { buildPromptEnvelope } from "../envelope";

export const DOCUMENT_UNDERSTANDING_MODULE_ID = "document-understanding";
export const DOCUMENT_UNDERSTANDING_PROMPT_VERSION = "1.0.0";

export function buildDocumentUnderstandingPrompt(params: {
  language: "id" | "en";
  documentsMeta: Array<{
    documentId: string;
    title: string;
    pageCount: number;
    unreadablePages: number[];
  }>;
  sourceChunks: Array<{
    documentId: string;
    pageNumber: number;
    heading?: string;
    text: string;
  }>;
}) {
  const roleInstruction = [
    "You are the Shared Knowledge Engine for HelpMyTask.",
    "Analyze the provided academic documents and extract a structured, factual, page-cited knowledge representation.",
    "Requirements:",
    "- Write summaries, topics, definitions, terminology, processes, concept relationships, and key numerical facts strictly from the provided source chunks.",
    `- Respond primarily in ${
      params.language === "id" ? "Bahasa Indonesia" : "English"
    } while preserving exact technical terms and proper nouns from the source.`,
    "- Attach accurate `sourceRefs` (`documentId` + `pageNumber`) to every topic, concept, term, process step, relationship, and fact.",
    "- Include any unreadable or low-confidence pages reported in the metadata inside `unreadableOrUncertainSections`.",
    "- Never invent definitions, statistics, quotations, or citations not grounded in the provided chunks.",
    "Output JSON must conform strictly to SharedKnowledgeRepresentation (schemaVersion: '1.0.0').",
  ].join("\n");

  const envelope = buildPromptEnvelope({
    moduleId: DOCUMENT_UNDERSTANDING_MODULE_ID,
    promptVersion: DOCUMENT_UNDERSTANDING_PROMPT_VERSION,
    roleInstruction,
    userConfig: {
      outputLanguage: params.language,
      documents: params.documentsMeta,
    },
    sourceChunks: params.sourceChunks,
  });

  return {
    ...envelope,
    schema: sharedKnowledgeSchema,
    promptVersion: `${DOCUMENT_UNDERSTANDING_MODULE_ID}@${DOCUMENT_UNDERSTANDING_PROMPT_VERSION}`,
  };
}

export type DocumentUnderstandingResult = SharedKnowledgeRepresentation;
