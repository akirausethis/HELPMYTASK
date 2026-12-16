export const VISUAL_SCENE_GEN_MODULE_ID = "visual-learning-scene-generation";
export const VISUAL_SCENE_GEN_PROMPT_VERSION = "1.0.0";

export function compileVisualScenePrompt(params: {
  visualStyle: string;
  aspectRatio: "16:9" | "9:16" | "1:1";
  styleBible: {
    palette?: string;
    visualMotif?: string;
    consistencyNotes?: string;
  };
  sceneTitle: string;
  visualPrompt: string;
  onScreenText: string;
}): string {
  return [
    `[${VISUAL_SCENE_GEN_MODULE_ID}@${VISUAL_SCENE_GEN_PROMPT_VERSION}]`,
    `Style: ${params.visualStyle}. Aspect ratio: ${params.aspectRatio}.`,
    params.styleBible.palette ? `Palette: ${params.styleBible.palette}.` : "",
    params.styleBible.visualMotif
      ? `Motifs: ${params.styleBible.visualMotif}.`
      : "",
    params.styleBible.consistencyNotes
      ? `Consistency: ${params.styleBible.consistencyNotes}.`
      : "",
    `Scene: ${params.sceneTitle}.`,
    `Visual description: ${params.visualPrompt}`,
    params.onScreenText
      ? `Readable on-screen label: "${params.onScreenText}"`
      : "",
    "Accuracy rule: Do not hallucinate extra labels, numbers, charts, or scientific claims.",
  ]
    .filter(Boolean)
    .join(" ");
}
