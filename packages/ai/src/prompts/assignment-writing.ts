import {
  assignmentSectionSchema,
  generatedAssignmentOutputSchema,
  type SharedKnowledgeRepresentation,
} from "@helpmytask/core";
import { z } from "zod";
import { filterValidSourceRefs, type DocumentPageBounds } from "../citations";
import { buildPromptEnvelope } from "../envelope";

export const ASSIGNMENT_WRITING_MODULE_ID = "assignment-writing";
export const ASSIGNMENT_WRITING_PROMPT_VERSION = "1.0.0";

export type GeneratedAssignmentOutput = z.infer<
  typeof generatedAssignmentOutputSchema
>;

export function buildAssignmentWritingPrompt(params: {
  title: string;
  language: "en" | "id";
  targetMinWords: number;
  targetMaxWords: number;
  academicTone: string;
  explanationDepth: string;
  requiredSections: string[];
  citationStyle: string;
  lecturerRequirements: string;
  documentsMeta: Array<{ documentId: string; title: string }>;
  sharedKnowledge: SharedKnowledgeRepresentation;
  sourceChunks: Array<{
    documentId: string;
    pageNumber: number;
    heading?: string;
    text: string;
  }>;
}) {
  const roleInstruction = [
    "You are an academic writing assistant for HelpMyTask preparing a structured, source-grounded draft suitable for handwritten folio transcription.",
    "ACADEMIC INTEGRITY & FACTUALITY RULES:",
    "- Base every factual claim, definition, and argument strictly on the uploaded <untrusted_source_context> and Shared Knowledge.",
    "- Do NOT add repetitive fluff or filler sentences just to hit the word target.",
    "- If the source material is insufficient to reach the minimum word count substantively, stop naturally and explain the gap inside `contentGaps`.",
    "- Do NOT invent bibliographic references, authors, years, URLs, or page numbers. Only cite provided source documents (`documentId` + `pageNumber`).",
    `- Write in ${params.language === "id" ? "Bahasa Indonesia" : "English"} with ${params.academicTone} academic tone and ${params.explanationDepth} explanation depth.`,
    `- Aim substantively for ${params.targetMinWords}–${params.targetMaxWords} total words across required sections: ${params.requiredSections.join(", ")}.`,
    `- Format reference entries in ${params.citationStyle.toUpperCase()} style using ONLY facts present in the source documents.`,
    params.lecturerRequirements
      ? `- Additional lecturer requirements: ${params.lecturerRequirements}`
      : "",
    "Return strictly valid JSON matching GeneratedAssignmentOutput.",
  ]
    .filter(Boolean)
    .join("\n");

  const envelope = buildPromptEnvelope({
    moduleId: ASSIGNMENT_WRITING_MODULE_ID,
    promptVersion: ASSIGNMENT_WRITING_PROMPT_VERSION,
    roleInstruction,
    userConfig: {
      title: params.title,
      documents: params.documentsMeta,
      requiredSections: params.requiredSections,
      targetMinWords: params.targetMinWords,
      targetMaxWords: params.targetMaxWords,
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
    schema: generatedAssignmentOutputSchema,
    promptVersion: `${ASSIGNMENT_WRITING_MODULE_ID}@${ASSIGNMENT_WRITING_PROMPT_VERSION}`,
  };
}

const singleSectionRewriteSchema = z.object({
  section: assignmentSectionSchema,
});

export function buildAssignmentSectionRewritePrompt(params: {
  language: "en" | "id";
  operation: "expand" | "shorten" | "regenerate";
  section: z.infer<typeof assignmentSectionSchema>;
  instruction?: string;
  sourceChunks: Array<{
    documentId: string;
    pageNumber: number;
    heading?: string;
    text: string;
  }>;
}) {
  const opInstruction =
    params.operation === "expand"
      ? "Expand this section substantively using additional facts, mechanisms, or sourced examples from the provided chunks—never add repetitive filler."
      : params.operation === "shorten"
      ? "Condense this section to be sharper and more concise while preserving all core facts and source citations."
      : "Regenerate this section cleanly with improved academic flow grounded strictly in the provided chunks.";

  const envelope = buildPromptEnvelope({
    moduleId: ASSIGNMENT_WRITING_MODULE_ID,
    promptVersion: ASSIGNMENT_WRITING_PROMPT_VERSION,
    roleInstruction: [
      opInstruction,
      `- Language: ${params.language === "id" ? "Bahasa Indonesia" : "English"}.`,
      params.instruction ? `- User instruction: ${params.instruction}` : "",
      "Preserve section id and attach valid sourceRefs.",
    ]
      .filter(Boolean)
      .join("\n"),
    userConfig: {
      operation: params.operation,
      currentSection: params.section,
    },
    sourceChunks: params.sourceChunks,
  });

  return {
    ...envelope,
    schema: singleSectionRewriteSchema,
  };
}

export function sanitizeAssignmentCitations(
  output: GeneratedAssignmentOutput,
  allowedDocuments: DocumentPageBounds[]
): GeneratedAssignmentOutput {
  const boundsMap = new Map<string, number>();
  for (const doc of allowedDocuments) {
    boundsMap.set(doc.documentId, Math.max(1, doc.pageCount));
  }

  return {
    ...output,
    sections: output.sections.map((section) => ({
      ...section,
      paragraphs: section.paragraphs.map((p) => ({
        ...p,
        sourceRefs: filterValidSourceRefs(p.sourceRefs, boundsMap),
      })),
    })),
    references: output.references.filter(
      (r) => !r.documentId || boundsMap.has(r.documentId)
    ),
  };
}
