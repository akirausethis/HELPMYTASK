import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createCanvas } from "@napi-rs/canvas";
import { isFfmpegAvailable } from "./audio-stitcher";

const execFileAsync = promisify(execFile);

function getCanvasDimensions(aspectRatio: "16:9" | "9:16" | "1:1") {
  switch (aspectRatio) {
    case "9:16":
      return { width: 720, height: 1280 };
    case "1:1":
      return { width: 1024, height: 1024 };
    case "16:9":
    default:
      return { width: 1280, height: 720 };
  }
}

function wrapLines(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let curr = "";
  for (const w of words) {
    if (!curr) curr = w;
    else if (curr.length + 1 + w.length <= maxChars) curr = `${curr} ${w}`;
    else {
      lines.push(curr);
      curr = w;
    }
  }
  if (curr) lines.push(curr);
  return lines;
}

/**
 * Renders a crisp editorial slide PNG for the Narrated Slide Alternative
 * (or scene keyframe preview) using @napi-rs/canvas.
 */
export function renderEditorialSlidePng(params: {
  sceneIndex: number;
  totalScenes: number;
  title: string;
  onScreenText: string;
  narrationSummary: string;
  citationLabel: string;
  aspectRatio: "16:9" | "9:16" | "1:1";
}): Uint8Array {
  const { width, height } = getCanvasDimensions(params.aspectRatio);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  // Warm archival paper background
  ctx.fillStyle = "#FAF8F5";
  ctx.fillRect(0, 0, width, height);

  // Forest green top accent rule
  ctx.fillStyle = "#1E4D3B";
  ctx.fillRect(0, 0, width, 12);

  const padX = Math.round(width * 0.08);
  const contentWidth = width - padX * 2;

  // Inner card surface
  ctx.fillStyle = "#FFFFFF";
  ctx.strokeStyle = "#E5E0D8";
  ctx.lineWidth = 2;
  const cardTop = Math.round(height * 0.11);
  const cardHeight = Math.round(height * 0.78);
  ctx.fillRect(padX, cardTop, contentWidth, cardHeight);
  ctx.strokeRect(padX, cardTop, contentWidth, cardHeight);

  const innerX = padX + 44;
  let cursorY = cardTop + 56;

  // Scene pill
  ctx.fillStyle = "#E8F0EC";
  ctx.fillRect(innerX, cursorY - 22, 160, 30);
  ctx.fillStyle = "#1E4D3B";
  ctx.font = "bold 15px sans-serif";
  ctx.fillText(
    `SCENE ${params.sceneIndex + 1} / ${params.totalScenes}`,
    innerX + 14,
    cursorY - 2
  );

  cursorY += 54;

  // Title
  ctx.fillStyle = "#1C1B19";
  ctx.font = "bold 34px serif";
  const maxTitleChars = params.aspectRatio === "9:16" ? 28 : 44;
  for (const line of wrapLines(params.title, maxTitleChars).slice(0, 3)) {
    ctx.fillText(line, innerX, cursorY);
    cursorY += 44;
  }

  cursorY += 16;

  // On-screen takeaway box
  const displayBody = params.onScreenText.trim() || params.narrationSummary;
  ctx.fillStyle = "#F2EFE9";
  ctx.fillRect(innerX, cursorY, contentWidth - 88, 170);
  ctx.fillStyle = "#1E4D3B";
  ctx.fillRect(innerX, cursorY, 6, 170);

  ctx.fillStyle = "#1C1B19";
  ctx.font = "22px sans-serif";
  const maxBodyChars = params.aspectRatio === "9:16" ? 34 : 56;
  let bodyY = cursorY + 42;
  for (const line of wrapLines(displayBody, maxBodyChars).slice(0, 4)) {
    ctx.fillText(line, innerX + 24, bodyY);
    bodyY += 32;
  }

  // Citation footer
  ctx.fillStyle = "#5C5852";
  ctx.font = "16px monospace";
  ctx.fillText(
    params.citationLabel || "Source-grounded lesson",
    innerX,
    cardTop + cardHeight - 30
  );

  const png = new Uint8Array(canvas.toBuffer("image/png"));
  canvas.width = 0;
  canvas.height = 0;
  return png;
}

export interface ComposeSceneInput {
  sceneIndex: number;
  durationSec: number;
  videoBytes?: Uint8Array | null;
  slidePngBytes?: Uint8Array | null;
  audioWavBytes?: Uint8Array | null;
}

export async function composeVisualLearningVideo(params: {
  aspectRatio: "16:9" | "9:16" | "1:1";
  scenes: ComposeSceneInput[];
  srtContent?: string | null;
}): Promise<
  | {
      rendered: true;
      mp4Buffer: Uint8Array;
      resolution: string;
    }
  | {
      rendered: false;
      reason: "FFMPEG_UNAVAILABLE";
    }
> {
  const hasFfmpeg = await isFfmpegAvailable();
  if (!hasFfmpeg) {
    return { rendered: false, reason: "FFMPEG_UNAVAILABLE" };
  }

  const { width, height } = getCanvasDimensions(params.aspectRatio);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "hmt-visual-"));

  try {
    const clipPaths: string[] = [];

    for (const scene of params.scenes) {
      const sceneOut = path.join(tmpDir, `scene-${scene.sceneIndex}.mp4`);
      const audioPath = scene.audioWavBytes
        ? path.join(tmpDir, `audio-${scene.sceneIndex}.wav`)
        : null;
      if (audioPath && scene.audioWavBytes) {
        await fs.writeFile(audioPath, scene.audioWavBytes);
      }

      if (scene.videoBytes) {
        const rawVid = path.join(tmpDir, `raw-${scene.sceneIndex}.mp4`);
        await fs.writeFile(rawVid, scene.videoBytes);
        const args = ["-y", "-i", rawVid];
        if (audioPath) {
          args.push(
            "-i",
            audioPath,
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-shortest"
          );
        }
        args.push(
          "-vf",
          `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          sceneOut
        );
        await execFileAsync("ffmpeg", args, { timeout: 120_000 });
        clipPaths.push(sceneOut);
      } else if (scene.slidePngBytes) {
        const imgPath = path.join(tmpDir, `slide-${scene.sceneIndex}.png`);
        await fs.writeFile(imgPath, scene.slidePngBytes);
        const args = ["-y", "-loop", "1", "-i", imgPath];
        if (audioPath) {
          args.push("-i", audioPath, "-shortest");
        } else {
          args.push("-t", String(Math.max(3, scene.durationSec)));
        }
        args.push(
          "-vf",
          `scale=${width}:${height},fps=24`,
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          ...(audioPath ? ["-c:a", "aac"] : []),
          sceneOut
        );
        await execFileAsync("ffmpeg", args, { timeout: 120_000 });
        clipPaths.push(sceneOut);
      }
    }

    if (clipPaths.length === 0) {
      throw new Error("No scene clips or slides available to compose video");
    }

    const concatList = path.join(tmpDir, "concat.txt");
    await fs.writeFile(
      concatList,
      clipPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"),
      "utf8"
    );

    const finalOut = path.join(tmpDir, "final.mp4");
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatList,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        finalOut,
      ],
      { timeout: 180_000 }
    );

    const mp4Buffer = new Uint8Array(await fs.readFile(finalOut));
    return {
      rendered: true,
      mp4Buffer,
      resolution: `${width}x${height}`,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
