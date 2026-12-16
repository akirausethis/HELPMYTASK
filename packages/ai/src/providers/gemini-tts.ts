import type { GoogleGenAI } from "@google/genai";
import { resolveModelForTier, type TtsProvider } from "../types";
import {
  getGeminiClient,
  runWithGeminiFallback,
  TTS_CANDIDATE_MODELS,
} from "./gemini-resilience";

export const GEMINI_TTS_VOICES = [
  "Kore",
  "Puck",
  "Zephyr",
  "Fenrir",
  "Aoede",
  "Charon",
] as const;

export function pcm16ToWav(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  numChannels = 1
): Uint8Array {
  const byteRate = sampleRate * numChannels * 2;
  const blockAlign = numChannels * 2;
  const wavBuffer = Buffer.alloc(44 + pcmBytes.byteLength);

  wavBuffer.write("RIFF", 0);
  wavBuffer.writeUInt32LE(36 + pcmBytes.byteLength, 4);
  wavBuffer.write("WAVE", 8);
  wavBuffer.write("fmt ", 12);
  wavBuffer.writeUInt32LE(16, 16); // PCM chunk size
  wavBuffer.writeUInt16LE(1, 20); // PCM format
  wavBuffer.writeUInt16LE(numChannels, 22);
  wavBuffer.writeUInt32LE(sampleRate, 24);
  wavBuffer.writeUInt32LE(byteRate, 28);
  wavBuffer.writeUInt16LE(blockAlign, 32);
  wavBuffer.writeUInt16LE(16, 34); // bits per sample
  wavBuffer.write("data", 36);
  wavBuffer.writeUInt32LE(pcmBytes.byteLength, 40);
  Buffer.from(pcmBytes).copy(wavBuffer, 44);

  return new Uint8Array(wavBuffer);
}

function readWavParams(wavBytes: Uint8Array): {
  sampleRate: number;
  numChannels: number;
  byteRate: number;
  pcmData: Uint8Array;
} {
  if (
    wavBytes.byteLength > 44 &&
    Buffer.from(wavBytes.subarray(0, 4)).toString("ascii") === "RIFF"
  ) {
    const buf = Buffer.from(wavBytes);
    const numChannels = buf.readUInt16LE(22) || 1;
    const sampleRate = buf.readUInt32LE(24) || 24000;
    const byteRate = buf.readUInt32LE(28) || sampleRate * numChannels * 2;
    return {
      sampleRate,
      numChannels,
      byteRate,
      pcmData: wavBytes.subarray(44),
    };
  }
  return {
    sampleRate: 24000,
    numChannels: 1,
    byteRate: 48000,
    pcmData: wavBytes,
  };
}

/**
 * Concatenates multiple PCM/WAV buffers into a single clean WAV buffer
 * (works seamlessly both with and without FFmpeg installed on the host).
 */
export function concatenateWavBuffers(wavBuffers: Uint8Array[]): Uint8Array {
  if (wavBuffers.length === 0) {
    return pcm16ToWav(new Uint8Array(0), 24000, 1);
  }
  const firstMeta = readWavParams(wavBuffers[0]!);
  const pcmSlices = wavBuffers.map((buf) => readWavParams(buf).pcmData);
  const totalPcmLen = pcmSlices.reduce((acc, s) => acc + s.byteLength, 0);
  const merged = new Uint8Array(totalPcmLen);
  let offset = 0;
  for (const slice of pcmSlices) {
    merged.set(slice, offset);
    offset += slice.byteLength;
  }
  return pcm16ToWav(merged, firstMeta.sampleRate, firstMeta.numChannels);
}

export class GeminiTtsProvider implements TtsProvider {
  public readonly providerId = "google-gemini";

  private async synthesizeSingleVoice(params: {
    ai: GoogleGenAI;
    modelId: string;
    text: string;
    voiceName: string;
  }): Promise<{ wavBytes: Uint8Array; durationSec: number; usedModelId: string }> {
    const { modelId: usedModelId, result } = await runWithGeminiFallback(
      [params.modelId, ...TTS_CANDIDATE_MODELS],
      async (candidateModel) => {
        const response = await params.ai.models.generateContent({
          model: candidateModel,
          contents: params.text,
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: params.voiceName,
                },
              },
            },
          },
        });

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (part.inlineData?.data) {
            const rawBytes = new Uint8Array(
              Buffer.from(part.inlineData.data, "base64")
            );
            const mime = part.inlineData.mimeType || "audio/L16;rate=24000";
            const isWav =
              mime.includes("wav") ||
              Buffer.from(rawBytes.subarray(0, 4)).toString("ascii") === "RIFF";
            const wavBytes = isWav ? rawBytes : pcm16ToWav(rawBytes, 24000, 1);
            const meta = readWavParams(wavBytes);
            const durationSec = Number(
              (meta.pcmData.byteLength / Math.max(1, meta.byteRate)).toFixed(2)
            );
            return { wavBytes, durationSec };
          }
        }
        throw new Error(
          `Gemini TTS (${candidateModel}) returned no audio inlineData.`
        );
      },
      { label: "tts" }
    );

    return { ...result, usedModelId };
  }

  async synthesizeSpeech(params: {
    script: string;
    language: "en" | "id";
    speakers: Array<{ id: string; voiceId: string }>;
    speakingSpeed?: number;
  }): Promise<{
    modelId: string;
    audioBuffer: Uint8Array;
    mimeType: string;
    durationSec: number;
  }> {
    // gemini-3.8-flash-tts and speechConfig require the v1beta endpoint
    const ai = getGeminiClient({ apiVersion: "v1beta" });
    const modelId = resolveModelForTier("tts-narration");
    const defaultVoice = params.speakers[0]?.voiceId || "Kore";

    if (params.speakers.length <= 1) {
      const single = await this.synthesizeSingleVoice({
        ai,
        modelId,
        text: params.script,
        voiceName: defaultVoice,
      });
      return {
        modelId,
        audioBuffer: single.wavBytes,
        mimeType: "audio/wav",
        durationSec: single.durationSec,
      };
    }

    // For multi-speaker scripts formatted as "speakerId: line", synthesize each
    // consecutive speaker turn with its assigned voice and stitch cleanly.
    const speakerVoiceMap = new Map(
      params.speakers.map((s) => [s.id.toLowerCase(), s.voiceId])
    );
    const turns: Array<{ voiceName: string; text: string }> = [];
    for (const rawLine of params.script.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const colonIdx = line.indexOf(":");
      let voiceName = defaultVoice;
      let spokenText = line;
      if (colonIdx > 0 && colonIdx < 40) {
        const prefix = line.slice(0, colonIdx).trim().toLowerCase();
        const mapped = speakerVoiceMap.get(prefix);
        if (mapped) {
          voiceName = mapped;
          spokenText = line.slice(colonIdx + 1).trim();
        }
      }
      if (!spokenText) continue;
      const prev = turns[turns.length - 1];
      if (prev && prev.voiceName === voiceName && prev.text.length < 1800) {
        prev.text = `${prev.text} ${spokenText}`;
      } else {
        turns.push({ voiceName, text: spokenText });
      }
    }

    if (turns.length === 0) {
      turns.push({ voiceName: defaultVoice, text: params.script });
    }

    const wavParts: Uint8Array[] = [];
    let totalDurationSec = 0;
    for (const turn of turns) {
      const res = await this.synthesizeSingleVoice({
        ai,
        modelId,
        text: turn.text,
        voiceName: turn.voiceName,
      });
      wavParts.push(res.wavBytes);
      totalDurationSec += res.durationSec;
    }

    const combined =
      wavParts.length === 1 ? wavParts[0]! : concatenateWavBuffers(wavParts);

    return {
      modelId,
      audioBuffer: combined,
      mimeType: "audio/wav",
      durationSec: Number(totalDurationSec.toFixed(2)),
    };
  }
}
