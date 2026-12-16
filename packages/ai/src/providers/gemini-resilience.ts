import { GoogleGenAI } from "@google/genai";
import { ConfigurationError } from "@helpmytask/core";
import { resolveModelForTier } from "../types";

/**
 * Resilience layer for Gemini calls on Free-Tier / high-demand conditions:
 * - Per-request timeouts (no more silently hanging jobs)
 * - Short exponential backoff for transient 503 "high demand" / 5xx / network errors
 * - Honors per-minute 429 retryDelay before switching models
 * - Long cooldown for per-day quota exhaustion, then falls through the model ladder
 * - Automatic retry WITHOUT responseJsonSchema when a schema is "too complex" for a model
 */

const REQUEST_TIMEOUT_MS = 120_000;
const OVERALL_DEADLINE_MS = 6 * 60_000;

export type GeminiErrorKind =
  | "daily_quota"
  | "minute_quota"
  | "overloaded"
  | "timeout"
  | "not_found"
  | "schema_too_complex"
  | "invalid_key"
  | "fatal";

export interface ClassifiedGeminiError {
  kind: GeminiErrorKind;
  retryAfterMs?: number;
  message: string;
}

export function classifyGeminiError(err: unknown): ClassifiedGeminiError {
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();
  const name = err instanceof Error ? err.name : "";

  if (
    lower.includes("too many states") ||
    (lower.includes("schema") && lower.includes("invalid_argument") && lower.includes("constraint"))
  ) {
    return { kind: "schema_too_complex", message };
  }

  if (
    lower.includes("api key not valid") ||
    lower.includes("api_key_invalid") ||
    lower.includes("permission_denied") ||
    lower.includes('"code":401') ||
    lower.includes('"code":403')
  ) {
    return { kind: "invalid_key", message };
  }

  if (
    lower.includes('"code":429') ||
    lower.includes("resource_exhausted") ||
    lower.includes("quota") ||
    lower.includes("rate limit")
  ) {
    if (/perday|per day|per_day|daily/i.test(message)) {
      return { kind: "daily_quota", message };
    }
    const delayMatch = message.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
    const retryAfterMs = delayMatch ? Math.ceil(Number(delayMatch[1]) * 1000) : 30_000;
    return { kind: "minute_quota", retryAfterMs, message };
  }

  if (
    lower.includes('"code":503') ||
    lower.includes('"code":500') ||
    lower.includes('"code":502') ||
    lower.includes('"code":504') ||
    lower.includes("unavailable") ||
    lower.includes("high demand") ||
    lower.includes("overloaded") ||
    lower.includes("internal error")
  ) {
    return { kind: "overloaded", message };
  }

  if (
    name === "AbortError" ||
    name === "TimeoutError" ||
    lower.includes("timed out") ||
    lower.includes("timeout") ||
    lower.includes("aborted") ||
    lower.includes("fetch failed") ||
    lower.includes("econnreset") ||
    lower.includes("etimedout") ||
    lower.includes("socket hang up") ||
    lower.includes("network")
  ) {
    return { kind: "timeout", message };
  }

  if (lower.includes('"code":404') || lower.includes("not_found") || lower.includes("is not found")) {
    return { kind: "not_found", message };
  }

  return { kind: "fatal", message };
}

const globalForCooldown = globalThis as unknown as {
  __helpmytaskModelCooldowns?: Map<string, number>;
};

function getCooldownMap(): Map<string, number> {
  if (!globalForCooldown.__helpmytaskModelCooldowns) {
    globalForCooldown.__helpmytaskModelCooldowns = new Map();
  }
  return globalForCooldown.__helpmytaskModelCooldowns;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getGeminiClient(options: { apiVersion?: string } = {}): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ConfigurationError("GEMINI_API_KEY is not configured on the server");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: REQUEST_TIMEOUT_MS,
      ...(options.apiVersion ? { apiVersion: options.apiVersion } : {}),
    },
  });
}

export type GeminiTier = "deep-reasoning" | "fast-structured" | "multimodal-ocr";

export function getTierCandidateModels(tier: GeminiTier): string[] {
  const primary = resolveModelForTier(tier);
  const ladder =
    tier === "deep-reasoning"
      ? [
          primary,
          "gemini-3.8-flash",
          "gemini-3.7-flash",
          "gemini-3.6-flash",
          "gemini-3.5-flash",
          "gemini-3.5-flash-lite",
          "gemini-3.1-flash-lite",
        ]
      : [
          primary,
          "gemini-3.6-flash",
          "gemini-3.5-flash",
          "gemini-3.7-flash",
          "gemini-3.5-flash-lite",
          "gemini-3.8-flash",
          "gemini-3.1-flash-lite",
        ];
  return [...new Set(ladder.filter(Boolean))];
}

export const TTS_CANDIDATE_MODELS = [
  "gemini-3.8-flash-tts",
  "gemini-2.5-flash-preview-tts",
];

export interface GeminiAttemptContext {
  /** false when the previous attempt hit "schema too complex" — caller should drop responseJsonSchema */
  structured: boolean;
}

export async function runWithGeminiFallback<T>(
  candidateModels: string[],
  executor: (modelId: string, ctx: GeminiAttemptContext) => Promise<T>,
  options: { label?: string; deadlineMs?: number } = {}
): Promise<{ modelId: string; result: T; structured: boolean }> {
  const cooldowns = getCooldownMap();
  const now = Date.now();
  const deadline = now + (options.deadlineMs ?? OVERALL_DEADLINE_MS);
  const label = options.label ?? "gemini";

  const unique = [...new Set(candidateModels)];
  const ready = unique.filter((m) => (cooldowns.get(m) ?? 0) <= now);
  const cooling = unique
    .filter((m) => (cooldowns.get(m) ?? 0) > now)
    .sort((a, b) => (cooldowns.get(a) ?? 0) - (cooldowns.get(b) ?? 0));
  const ordered = [...ready, ...cooling];

  const seenKinds = new Set<GeminiErrorKind>();
  let lastError: unknown = null;

  for (const modelId of ordered) {
    let structured = true;
    let transientAttempts = 0;
    let quotaWaits = 0;

    while (Date.now() < deadline) {
      try {
        const result = await executor(modelId, { structured });
        cooldowns.delete(modelId);
        return { modelId, result, structured };
      } catch (err) {
        lastError = err;
        const classified = classifyGeminiError(err);
        seenKinds.add(classified.kind);

        if (classified.kind === "schema_too_complex" && structured) {
          console.warn(`[GEMINI_RESILIENCE] ${label}: schema too complex for ${modelId}; retrying in JSON mode.`);
          structured = false;
          continue;
        }

        if (classified.kind === "overloaded" || classified.kind === "timeout") {
          transientAttempts += 1;
          if (transientAttempts <= 2) {
            const backoff = 2500 * transientAttempts + Math.floor(Math.random() * 1200);
            console.warn(
              `[GEMINI_RESILIENCE] ${label}: ${modelId} ${classified.kind}; retry ${transientAttempts}/2 in ${backoff}ms.`
            );
            await sleep(backoff);
            continue;
          }
          cooldowns.set(modelId, Date.now() + 45_000);
          break;
        }

        if (classified.kind === "minute_quota") {
          const waitMs = classified.retryAfterMs ?? 30_000;
          if (quotaWaits < 1 && waitMs <= 35_000 && Date.now() + waitMs < deadline) {
            quotaWaits += 1;
            console.warn(`[GEMINI_RESILIENCE] ${label}: ${modelId} per-minute limit; waiting ${waitMs}ms.`);
            await sleep(waitMs + 500);
            continue;
          }
          cooldowns.set(modelId, Date.now() + Math.max(waitMs, 60_000));
          break;
        }

        if (classified.kind === "daily_quota") {
          console.warn(`[GEMINI_RESILIENCE] ${label}: ${modelId} daily quota exhausted; switching model.`);
          cooldowns.set(modelId, Date.now() + 6 * 60 * 60_000);
          break;
        }

        if (classified.kind === "not_found") {
          cooldowns.set(modelId, Date.now() + 24 * 60 * 60_000);
          break;
        }

        // invalid_key / fatal / schema error even in JSON mode → surface immediately
        throw err;
      }
    }

    if (Date.now() >= deadline) break;
  }

  if (seenKinds.has("daily_quota") && !seenKinds.has("overloaded") && !seenKinds.has("timeout")) {
    throw new Error(
      "Kuota harian Gemini Free Tier untuk semua model sudah habis. Kuota direset setiap hari sekitar pukul 15:00 WIB, atau gunakan API key dengan billing aktif. Setelah itu klik Retry."
    );
  }
  if (seenKinds.has("overloaded") || seenKinds.has("timeout")) {
    throw new Error(
      "Server Gemini sedang sangat sibuk (high demand / timeout) untuk semua model. Tidak ada data yang hilang — klik Retry 1–2 menit lagi."
    );
  }
  if (seenKinds.has("minute_quota")) {
    throw new Error(
      "Batas request per menit Gemini Free Tier tercapai. Tunggu sekitar 1 menit lalu klik Retry."
    );
  }
  throw lastError instanceof Error ? lastError : new Error("All Gemini models failed to respond.");
}
