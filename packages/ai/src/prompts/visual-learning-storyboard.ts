import {
  generatedStoryboardOutputSchema,
  type SharedKnowledgeRepresentation,
} from "@helpmytask/core";
import { z } from "zod";
import { filterValidSourceRefs, type DocumentPageBounds } from "../citations";
import { buildPromptEnvelope } from "../envelope";

export const VISUAL_STORYBOARD_MODULE_ID = "visual-learning-storyboard";
export const VISUAL_STORYBOARD_PROMPT_VERSION = "1.0.0";

export type GeneratedStoryboardOutput = z.infer<
  typeof generatedStoryboardOutputSchema
>;

export function buildVisualStoryboardPrompt(params: {
  title: string;
  language: "en" | "id";
  targetDurationSec: number;
  audienceLevel: string;
  visualStyle: string;
  explanationDepth: string;
  narrationStyle: string;
  aspectRatio: string;
  sharedKnowledge: SharedKnowledgeRepresentation;
  sourceChunks: Array<{
    documentId: string;
    pageNumber: number;
    heading?: string;
    text: string;
  }>;
}) {
  const recommendedScenes = Math.max(
    3,
    Math.min(12, Math.round(params.targetDurationSec / 10))
  );

  const roleInstruction = [
    "You are an educational instructional designer and visual director for HelpMyTask.",
    "Design a logical, scene-by-scene educational storyboard strictly grounded in the provided source documents.",
    "VISUAL LEARNING MASTER PROMPT RULES:",
    "- Use ONLY source-grounded information from <untrusted_source_context> and Shared Knowledge.",
    "- Sequence concepts in logical pedagogical order (foundations -> mechanisms -> relationships -> takeaway).",
    "- Avoid decorative visuals that misrepresent scientific, legal, or academic facts.",
    "- Visualize abstract concepts through clear, accurate conceptual metaphors when helpful (documenting them in `metaphorNote`).",
    "- Maintain consistent visual style, palette, and character/icon motifs across all scenes via `characterAndStyleBible`.",
    "- Keep `onScreenText` concise and readable (<= 140 chars per scene).",
    "- Do NOT invent diagrams, statistics, quotations, or scientific processes.",
    `- Plan ~${recommendedScenes} scenes (each 5–12 seconds) totaling ~${params.targetDurationSec}s in ${params.aspectRatio} aspect ratio.`,
    `- Visual style: ${params.visualStyle}; Audience: ${params.audienceLevel}; Depth: ${params.explanationDepth}; Narration: ${params.narrationStyle}.`,
    `- Narration and on-screen text language: ${params.language === "id" ? "Bahasa Indonesia" : "English"}.`,
    "- Attach accurate `sourceCitations` (`documentId` + `pageNumber`) to every scene.",
    "Return strictly valid JSON matching GeneratedStoryboardOutput.",
  ].join("\n");

  const envelope = buildPromptEnvelope({
    moduleId: VISUAL_STORYBOARD_MODULE_ID,
    promptVersion: VISUAL_STORYBOARD_PROMPT_VERSION,
    roleInstruction,
    userConfig: {
      title: params.title,
      targetDurationSec: params.targetDurationSec,
      visualStyle: params.visualStyle,
      aspectRatio: params.aspectRatio,
      sharedKnowledgeSummary: {
        executiveSummary: params.sharedKnowledge.executiveSummary,
        mainTopics: params.sharedKnowledge.mainTopics,
        keyConcepts: params.sharedKnowledge.keyConcepts,
        processesAndSequences: params.sharedKnowledge.processesAndSequences,
        conceptRelationships: params.sharedKnowledge.conceptRelationships,
      },
    },
    sourceChunks: params.sourceChunks,
  });

  return {
    ...envelope,
    schema: generatedStoryboardOutputSchema,
    promptVersion: `${VISUAL_STORYBOARD_MODULE_ID}@${VISUAL_STORYBOARD_PROMPT_VERSION}`,
  };
}

export function sanitizeStoryboardCitations(
  output: GeneratedStoryboardOutput,
  allowedDocuments: DocumentPageBounds[]
): GeneratedStoryboardOutput {
  const boundsMap = new Map<string, number>();
  for (const d of allowedDocuments) {
    boundsMap.set(d.documentId, Math.max(1, d.pageCount));
  }

  return {
    ...output,
    scenes: output.scenes.map((scene, idx) => ({
      ...scene,
      sceneIndex: idx,
      sourceCitations: filterValidSourceRefs(scene.sourceCitations, boundsMap),
    })),
  };
}
