import { z } from "zod";
import { supportedLanguageSchema } from "./workspace";
import { sourceRefSchema } from "./document";

export const visualStyleSchema = z.enum([
  "editorial_diagram",
  "clean_whiteboard",
  "scientific_illustration",
  "minimal_motion",
]);

export const aspectRatioSchema = z.enum(["16:9", "9:16", "1:1"]);

export const renderModeSchema = z.enum([
  "ai_video",
  "narrated_slides_fallback",
]);

export const createVisualLearningSchema = z.object({
  workspaceId: z.string().uuid(),
  title: z.string().trim().min(2).max(160),
  documentIds: z.array(z.string().uuid()).min(1).max(20),
  language: supportedLanguageSchema.default("en"),
  targetDurationSec: z.number().int().min(20).max(300).default(90),
  audienceLevel: z
    .enum(["high_school", "university", "graduate", "general"])
    .default("university"),
  visualStyle: visualStyleSchema.default("editorial_diagram"),
  explanationDepth: z.enum(["concise", "balanced", "thorough"]).default("balanced"),
  narrationStyle: z
    .enum(["clear_educator", "storytelling", "analytical_brief"])
    .default("clear_educator"),
  aspectRatio: aspectRatioSchema.default("16:9"),
  subtitleEnabled: z.boolean().default(true),
  renderMode: renderModeSchema.default("ai_video"),
});

export const visualSceneSchema = z.object({
  sceneIndex: z.number().int().min(0),
  title: z.string().min(1),
  durationSec: z.number().min(3).max(15),
  visualPrompt: z.string().min(10),
  narrationText: z.string().min(5),
  onScreenText: z.string().max(180),
  metaphorNote: z.string().optional().default(""),
  sourceCitations: z.array(sourceRefSchema),
});

export const generatedStoryboardOutputSchema = z.object({
  learningOutline: z.object({
    coreObjective: z.string(),
    logicalProgression: z.array(z.string()),
  }),
  characterAndStyleBible: z.object({
    palette: z.string(),
    visualMotif: z.string(),
    consistencyNotes: z.string(),
  }),
  scenes: z.array(visualSceneSchema).min(2).max(20),
});

export const visualLearningPatchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save-scenes"),
    storyboardId: z.string().uuid(),
    renderMode: renderModeSchema.optional(),
    subtitleEnabled: z.boolean().optional(),
    scenes: z.array(
      z.object({
        id: z.string().uuid(),
        title: z.string().trim().min(1).max(160),
        durationSec: z.number().min(3).max(15),
        visualPrompt: z.string().trim().min(5).max(2000),
        narrationText: z.string().trim().min(3).max(2000),
        onScreenText: z.string().trim().max(180),
      })
    ),
  }),
  z.object({
    action: z.literal("render"),
    storyboardId: z.string().uuid(),
    renderMode: renderModeSchema,
  }),
  z.object({
    action: z.literal("retry-storyboard"),
    storyboardId: z.string().uuid(),
  }),
]);

export function estimateVisualLearningCostUsd(params: {
  scenes: Array<{ durationSec: number; narrationText: string }>;
  renderMode: "ai_video" | "narrated_slides_fallback";
}): {
  totalDurationSec: number;
  estimatedVideoCostUsd: number;
  estimatedTtsCostUsd: number;
  estimatedTotalUsd: number;
} {
  const totalDurationSec = params.scenes.reduce(
    (acc, s) => acc + s.durationSec,
    0
  );
  // gemini-omni-1.2-flash ~ $0.07/sec 720p; narrated slides = $0 video generation
  const estimatedVideoCostUsd =
    params.renderMode === "ai_video"
      ? Number((totalDurationSec * 0.07).toFixed(2))
      : 0;
  // ~25 audio tokens/sec * $9/1M promo (~$0.000225/sec)
  const estimatedTtsCostUsd = Number((totalDurationSec * 0.0003).toFixed(3));
  return {
    totalDurationSec,
    estimatedVideoCostUsd,
    estimatedTtsCostUsd,
    estimatedTotalUsd: Number(
      (estimatedVideoCostUsd + estimatedTtsCostUsd).toFixed(3)
    ),
  };
}
