import { GoogleGenAI } from "@google/genai";
import { ConfigurationError } from "@helpmytask/core";
import { resolveModelForTier, type VideoProvider } from "../types";

export interface SrtCueInput {
  sceneIndex: number;
  durationSec: number;
  text: string;
}

function formatSrtTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(
    2,
    "0"
  )}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function buildSrtSubtitles(cues: SrtCueInput[]): string {
  let cursor = 0;
  const blocks: string[] = [];

  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i]!;
    const start = cursor;
    const end = cursor + Math.max(1, cue.durationSec);
    cursor = end;

    blocks.push(
      `${i + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${cue.text.trim()}`
    );
  }

  return blocks.join("\n\n") + "\n";
}

export class GeminiVideoProvider implements VideoProvider {
  public readonly providerId = "google-gemini";

  async generateSceneClip(params: {
    prompt: string;
    durationSec: number;
    aspectRatio: "16:9" | "9:16" | "1:1";
    referenceImageUrl?: string;
  }): Promise<{
    modelId: string;
    videoBuffer: Uint8Array;
    mimeType: string;
    durationSec: number;
  }> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new ConfigurationError(
        "GEMINI_API_KEY is not configured on the server"
      );
    }

    const ai = new GoogleGenAI({ apiKey });
    const modelId = resolveModelForTier("video-scene");

    const interaction = await ai.interactions.create({
      model: modelId,
      input: `${params.prompt}\nAspect ratio: ${params.aspectRatio}. Target clip duration: ${Math.min(
        15,
        Math.max(3, Math.round(params.durationSec))
      )} seconds. Keep any text crisp and legible; do not invent scientific symbols or labels.`,
    });

    const videoOut = interaction.output_video;
    if (videoOut?.data) {
      return {
        modelId,
        videoBuffer: new Uint8Array(Buffer.from(videoOut.data, "base64")),
        mimeType: videoOut.mime_type || "video/mp4",
        durationSec: params.durationSec,
      };
    }

    if (videoOut?.uri) {
      const res = await fetch(videoOut.uri);
      if (!res.ok) {
        throw new Error(
          `Failed downloading generated video URI (${res.status})`
        );
      }
      const arr = new Uint8Array(await res.arrayBuffer());
      return {
        modelId,
        videoBuffer: arr,
        mimeType: videoOut.mime_type || "video/mp4",
        durationSec: params.durationSec,
      };
    }

    throw new Error(
      `Video model ${modelId} returned no output_video (ensure Paid Tier billing is active).`
    );
  }
}
