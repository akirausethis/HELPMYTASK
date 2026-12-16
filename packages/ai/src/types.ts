import { z } from "zod";

export type TaskTier =
  | "deep-reasoning"
  | "fast-structured"
  | "multimodal-ocr"
  | "embedding"
  | "video-scene"
  | "tts-narration"
  | "stt-verbatim";

export interface ModelRoutingConfig {
  reasoningModel: string;
  fastModel: string;
  ocrModel: string;
  embeddingModel: string;
  embeddingDimensions: number;
  videoModel: string;
  ttsModel: string;
  sttModel: string;
}

export function getModelRoutingConfig(): ModelRoutingConfig {
  return {
    reasoningModel: process.env.AI_MODEL_REASONING || "gemini-3.8-flash",
    fastModel: process.env.AI_MODEL_FAST || "gemini-3.6-flash",
    ocrModel: process.env.AI_MODEL_OCR || process.env.AI_MODEL_REASONING || "gemini-3.8-flash",
    embeddingModel: process.env.AI_MODEL_EMBEDDING || "gemini-embedding-2",
    embeddingDimensions: 1536,
    videoModel: process.env.AI_MODEL_VIDEO || "gemini-omni-1.2-flash",
    ttsModel: process.env.AI_MODEL_TTS || "gemini-3.8-flash-tts",
    sttModel: process.env.AI_MODEL_STT || "nova-3",
  };
}

export function resolveModelForTier(
  tier: TaskTier,
  config: ModelRoutingConfig = getModelRoutingConfig()
): string {
  switch (tier) {
    case "deep-reasoning":
      return config.reasoningModel;
    case "fast-structured":
      return config.fastModel;
    case "multimodal-ocr":
      return config.ocrModel;
    case "embedding":
      return config.embeddingModel;
    case "video-scene":
      return config.videoModel;
    case "tts-narration":
      return config.ttsModel;
    case "stt-verbatim":
      return config.sttModel;
  }
}

export interface TokenUsageMetrics {
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
}

export interface LlmGenerateOptions<TOutput> {
  tier: "deep-reasoning" | "fast-structured" | "multimodal-ocr";
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodType<TOutput>;
  temperature?: number;
}

export interface LlmProvider {
  readonly providerId: string;
  generateStructured<TOutput>(options: LlmGenerateOptions<TOutput>): Promise<{
    modelId: string;
    data: TOutput;
    usage: TokenUsageMetrics;
  }>;
}

export interface EmbeddingProvider {
  readonly providerId: string;
  embedTexts(inputs: string[]): Promise<{
    modelId: string;
    vectors: number[][];
    inputTokens: number;
  }>;
}

export interface TtsProvider {
  readonly providerId: string;
  synthesizeSpeech(params: {
    script: string;
    language: "en" | "id";
    speakers: Array<{ id: string; voiceId: string }>;
    speakingSpeed?: number;
  }): Promise<{
    modelId: string;
    audioBuffer: Uint8Array;
    mimeType: string;
    durationSec: number;
  }>;
}

export interface SttWordToken {
  wordIndex: number;
  word: string;
  punctuatedWord: string;
  startMs: number;
  endMs: number;
  confidence: number;
  isFiller: boolean;
  speakerLabel?: string;
}

export interface SttProvider {
  readonly providerId: string;
  transcribeAudio(params: {
    audioUrl: string;
    language: "en" | "id" | "auto";
    verbatim: boolean;
  }): Promise<{
    modelId: string;
    languageDetected: string;
    verbatimText: string;
    meanConfidence: number;
    words: SttWordToken[];
  }>;
}

export interface VideoProvider {
  readonly providerId: string;
  generateSceneClip(params: {
    prompt: string;
    durationSec: number;
    aspectRatio: "16:9" | "9:16" | "1:1";
    referenceImageUrl?: string;
  }): Promise<{
    modelId: string;
    videoBuffer: Uint8Array;
    mimeType: string;
    durationSec: number;
  }>;
}
