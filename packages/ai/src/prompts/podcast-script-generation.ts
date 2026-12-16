import {
  generatedPodcastScriptOutputSchema,
  type SharedKnowledgeRepresentation,
} from "@helpmytask/core";
import { z } from "zod";
import { filterValidSourceRefs, type DocumentPageBounds } from "../citations";
import { buildPromptEnvelope } from "../envelope";

export const PODCAST_SCRIPT_MODULE_ID = "podcast-script-generation";
export const PODCAST_SCRIPT_PROMPT_VERSION = "1.0.0";

export type GeneratedPodcastScriptOutput = z.infer<
  typeof generatedPodcastScriptOutputSchema
>;

export function buildPodcastScriptPrompt(params: {
  title: string;
  language: "en" | "id";
  format: string;
  targetDurationMin: number;
  speakerCount: number;
  speakingStyle: string;
  explanationDepth: string;
  audienceLevel: string;
  includeIntroOutro: boolean;
  speakers: Array<{ id: string; name: string; role: string; voiceId: string }>;
  sharedKnowledge: SharedKnowledgeRepresentation;
  sourceChunks: Array<{
    documentId: string;
    pageNumber: number;
    heading?: string;
    text: string;
  }>;
}) {
  const targetWords = Math.round(params.targetDurationMin * 135);

  const roleInstruction = [
    "You are an educational audio scriptwriter for HelpMyTask.",
    "Write a natural, informative podcast script grounded strictly in the provided source documents and Shared Knowledge.",
    "REQUIREMENTS:",
    `- Format: ${params.format}; Speakers (${params.speakerCount}): ${params.speakers
      .map((s) => `${s.id} (${s.name}, ${s.role})`)
      .join(", ")}.`,
    `- Target duration: ~${params.targetDurationMin} minutes (~${targetWords} words).`,
    `- Language: ${params.language === "id" ? "Bahasa Indonesia" : "English"}.`,
    `- Style: ${params.speakingStyle}; Depth: ${params.explanationDepth}; Audience: ${params.audienceLevel}.`,
    params.includeIntroOutro
      ? "- Include a crisp topic intro and concise closing recap."
      : "- Start directly into the core concepts without intro/outro fluff.",
    "- Preserve key terminology, numbers, and factual relationships accurately.",
    "- Explain difficult concepts in natural spoken language with clear conversational transitions.",
    "- Do NOT invent facts or fake quotations attributed to authors/researchers.",
    "- Avoid repetitive filler banter; every speaker turn must contribute meaningfully.",
    "- Set `isIllustrativeExample: true` whenever a turn uses an analogy/illustrative example rather than stating a direct source fact.",
    "- Include cumulative `timestampSec` estimates and clear `sectionTitle` transitions.",
    "- Attach `sourceRefs` (`documentId` + `pageNumber`) for factual segments.",
    "Return strictly valid JSON matching GeneratedPodcastScriptOutput.",
  ].join("\n");

  const envelope = buildPromptEnvelope({
    moduleId: PODCAST_SCRIPT_MODULE_ID,
    promptVersion: PODCAST_SCRIPT_PROMPT_VERSION,
    roleInstruction,
    userConfig: {
      title: params.title,
      speakers: params.speakers,
      sharedKnowledgeSummary: {
        executiveSummary: params.sharedKnowledge.executiveSummary,
        mainTopics: params.sharedKnowledge.mainTopics,
        keyConcepts: params.sharedKnowledge.keyConcepts,
        terminologyAndNames: params.sharedKnowledge.terminologyAndNames,
        importantNumbersAndFacts:
          params.sharedKnowledge.importantNumbersAndFacts,
      },
    },
    sourceChunks: params.sourceChunks,
  });

  return {
    ...envelope,
    schema: generatedPodcastScriptOutputSchema,
    promptVersion: `${PODCAST_SCRIPT_MODULE_ID}@${PODCAST_SCRIPT_PROMPT_VERSION}`,
  };
}

export function sanitizePodcastCitations(
  output: GeneratedPodcastScriptOutput,
  allowedDocuments: DocumentPageBounds[]
): GeneratedPodcastScriptOutput {
  const boundsMap = new Map<string, number>();
  for (const d of allowedDocuments) {
    boundsMap.set(d.documentId, Math.max(1, d.pageCount));
  }

  return {
    ...output,
    segments: output.segments.map((seg) => ({
      ...seg,
      sourceRefs: filterValidSourceRefs(seg.sourceRefs, boundsMap),
    })),
  };
}
