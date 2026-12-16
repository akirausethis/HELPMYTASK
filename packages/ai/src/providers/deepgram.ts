import { ConfigurationError, LOW_CONFIDENCE_THRESHOLD } from "@helpmytask/core";
import {
  resolveModelForTier,
  type SttProvider,
  type SttWordToken,
} from "../types";

const FILLER_WORDS = new Set([
  "uh",
  "um",
  "uhh",
  "umm",
  "er",
  "erm",
  "like",
  "hmm",
  "emm",
  "anu",
  "eh",
  "eee",
  "ya",
  "gitu",
  "kayak",
]);

interface DeepgramWordRaw {
  word?: string;
  punctuated_word?: string;
  start?: number;
  end?: number;
  confidence?: number;
  speaker?: number;
}

interface DeepgramApiResponse {
  metadata?: {
    model_info?: Record<string, { name?: string }>;
  };
  results?: {
    channels?: Array<{
      detected_language?: string;
      alternatives?: Array<{
        transcript?: string;
        confidence?: number;
        words?: DeepgramWordRaw[];
      }>;
    }>;
  };
}

export function normalizeDeepgramResponse(
  payload: DeepgramApiResponse,
  modelId: string
): {
  modelId: string;
  languageDetected: string;
  verbatimText: string;
  meanConfidence: number;
  words: SttWordToken[];
} {
  const channel = payload.results?.channels?.[0];
  const alt = channel?.alternatives?.[0];
  const rawWords = alt?.words ?? [];

  const words: SttWordToken[] = rawWords.map((w, index) => {
    const cleanWord = (w.word ?? "").trim();
    const punctuated = (w.punctuated_word ?? cleanWord).trim();
    const confidence = typeof w.confidence === "number" ? w.confidence : 0;

    return {
      wordIndex: index,
      word: cleanWord,
      punctuatedWord: punctuated || cleanWord,
      startMs: Math.max(0, Math.round((w.start ?? 0) * 1000)),
      endMs: Math.max(0, Math.round((w.end ?? 0) * 1000)),
      confidence,
      isFiller: FILLER_WORDS.has(cleanWord.toLowerCase()),
      ...(typeof w.speaker === "number"
        ? { speakerLabel: `Speaker ${w.speaker + 1}` }
        : {}),
    };
  });

  const meanConfidence =
    words.length > 0
      ? Number(
          (
            words.reduce((acc, w) => acc + w.confidence, 0) / words.length
          ).toFixed(3)
        )
      : alt?.confidence ?? 0;

  return {
    modelId,
    languageDetected: channel?.detected_language || "unknown",
    verbatimText: (alt?.transcript ?? "").trim(),
    meanConfidence,
    words,
  };
}

export function countLowConfidenceWords(words: SttWordToken[]): number {
  return words.filter((w) => w.confidence < LOW_CONFIDENCE_THRESHOLD).length;
}

export class DeepgramSttProvider implements SttProvider {
  public readonly providerId = "deepgram";

  async transcribeAudio(params: {
    audioUrl: string;
    language: "en" | "id" | "auto";
    verbatim: boolean;
  }): Promise<{
    modelId: string;
    languageDetected: string;
    verbatimText: string;
    meanConfidence: number;
    words: SttWordToken[];
  }> {
    const apiKey = process.env.DEEPGRAM_API_KEY?.trim();
    if (!apiKey) {
      throw new ConfigurationError(
        "DEEPGRAM_API_KEY is not configured on the server"
      );
    }

    const modelId = resolveModelForTier("stt-verbatim");
    const query = new URLSearchParams({
      model: modelId,
      punctuate: "true",
      smart_format: params.verbatim ? "false" : "true",
      filler_words: params.verbatim ? "true" : "false",
      diarize: "true",
      utterances: "true",
    });

    if (params.language === "auto") {
      query.set("detect_language", "true");
    } else {
      query.set("language", params.language);
    }

    const response = await fetch(
      `https://api.deepgram.com/v1/listen?${query.toString()}`,
      {
        method: "POST",
        headers: {
          Authorization: `Token ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: params.audioUrl }),
      }
    );

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(
        `Deepgram STT failed (${response.status}): ${errBody.slice(0, 300)}`
      );
    }

    const payload = (await response.json()) as DeepgramApiResponse;
    return normalizeDeepgramResponse(payload, modelId);
  }
}
