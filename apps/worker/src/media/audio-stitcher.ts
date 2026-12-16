import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { concatenateWavBuffers } from "@helpmytask/ai";

const execFileAsync = promisify(execFile);

export async function isFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync("ffmpeg", ["-version"], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export async function stitchAudioSegments(params: {
  wavBuffers: Uint8Array[];
  speakingSpeed?: number;
}): Promise<{
  outputBuffer: Uint8Array;
  mimeType: "audio/mpeg" | "audio/wav";
  extension: "mp3" | "wav";
  encoder: "ffmpeg-mp3" | "wav-fallback";
}> {
  if (params.wavBuffers.length === 0) {
    throw new Error("No audio segments provided to stitch");
  }

  const hasFfmpeg = await isFfmpegAvailable();
  if (!hasFfmpeg) {
    const mergedWav = concatenateWavBuffers(params.wavBuffers);
    return {
      outputBuffer: mergedWav,
      mimeType: "audio/wav",
      extension: "wav",
      encoder: "wav-fallback",
    };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "hmt-podcast-"));
  try {
    const segmentPaths: string[] = [];
    for (let i = 0; i < params.wavBuffers.length; i += 1) {
      const segPath = path.join(tmpDir, `seg-${i}.wav`);
      await fs.writeFile(segPath, params.wavBuffers[i]!);
      segmentPaths.push(segPath);
    }

    const concatListPath = path.join(tmpDir, "concat.txt");
    const concatContent = segmentPaths
      .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
      .join("\n");
    await fs.writeFile(concatListPath, concatContent, "utf8");

    const outPath = path.join(tmpDir, "output.mp3");
    const speed = params.speakingSpeed ?? 1.0;
    const filters = ["loudnorm=I=-16:TP=-1.5:LRA=11"];
    if (Math.abs(speed - 1.0) >= 0.03) {
      filters.unshift(`atempo=${Math.min(2.0, Math.max(0.5, speed))}`);
    }

    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatListPath,
        "-af",
        filters.join(","),
        "-codec:a",
        "libmp3lame",
        "-b:a",
        "128k",
        outPath,
      ],
      { timeout: 120_000 }
    );

    const mp3Bytes = new Uint8Array(await fs.readFile(outPath));
    return {
      outputBuffer: mp3Bytes,
      mimeType: "audio/mpeg",
      extension: "mp3",
      encoder: "ffmpeg-mp3",
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
