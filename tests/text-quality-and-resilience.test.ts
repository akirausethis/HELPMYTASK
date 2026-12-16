import { describe, expect, it } from "vitest";
import {
  assessTextQuality,
  stripCorruptedGlyphs,
} from "../packages/core/src/pdf/text-quality";
import { classifyGeminiError } from "../packages/ai/src/providers/gemini-resilience";

// Real excerpt of a corrupted hidden OCR layer from a scanned Indonesian textbook
const CORRUPTED_LAYER = `BAB 3 TATA SUSUNAN MASYARAKAIT DI INDONESRA
I. Pe」sekuЯan Hukum (REC皿S GEM醐NSCHAP)
刷帝謹晶瞬闇謂酵謝謀謡
menegas斑部
"Cahwa untuk mengetahu冊kum' maka yang terutama Pe血
diselic闘は dalah pada waktu dan bifamana Serta di dae「ah mana
s鰻dan susunan badan-badan persekutuan hukum di mana`;

const CLEAN_INDONESIAN = `BAB 3 TATA SUSUNAN MASYARAKAT DI INDONESIA
1. Persekutuan Hukum (Rechts Gemeenschap)
Menurut Prof. Dr. R. Soepomo, SH., (1993:45) dijelaskan bahwa Van Vollenhoven
di dalam orasinya tanggal 2 Oktober 1901 menegaskan: "Bahwa untuk mengetahui
hukum, maka yang terutama perlu diselidiki adalah pada waktu dan bilamana serta
di daerah mana sifat dan susunan badan-badan persekutuan hukum di mana
orang-orang yang dikuasai oleh hukum itu hidup sehari-hari."`;

describe("PDF text-layer quality detection", () => {
  it("flags a corrupted scanner OCR layer containing Hanzi/Kana glyph soup", () => {
    const q = assessTextQuality(CORRUPTED_LAYER);
    expect(q.cjkChars).toBeGreaterThan(10);
    expect(q.isGarbled).toBe(true);
  });

  it("accepts clean Indonesian academic prose with citations and punctuation", () => {
    const q = assessTextQuality(CLEAN_INDONESIAN);
    expect(q.cjkChars).toBe(0);
    expect(q.score).toBeGreaterThan(0.99);
    expect(q.isGarbled).toBe(false);
  });

  it("does not flag very short or empty pages as garbled (they route to OCR via low-text)", () => {
    expect(assessTextQuality("").isGarbled).toBe(false);
    expect(assessTextQuality("75").isGarbled).toBe(false);
  });

  it("strips CJK and stray glyphs from a corrupted layer without inventing text", () => {
    const cleaned = stripCorruptedGlyphs(CORRUPTED_LAYER);
    expect(/[\u3000-\u9fff]/.test(cleaned)).toBe(false);
    expect(cleaned).toContain("TATA SUSUNAN");
    expect(cleaned.length).toBeLessThan(CORRUPTED_LAYER.length);
  });
});

describe("Gemini error classification for resilient fallback", () => {
  it("classifies 503 high-demand as transient overload (retry, not long cooldown)", () => {
    const err = new Error(
      '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary.","status":"UNAVAILABLE"}}'
    );
    expect(classifyGeminiError(err).kind).toBe("overloaded");
  });

  it("distinguishes per-day quota from per-minute quota and parses retryDelay", () => {
    const daily = new Error(
      '{"error":{"code":429,"message":"You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_requests, limit: 20","details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}}'
    );
    expect(classifyGeminiError(daily).kind).toBe("daily_quota");

    const minute = new Error(
      '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","details":[{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"},{"retryDelay":"17s"}]}}'
    );
    const c = classifyGeminiError(minute);
    expect(c.kind).toBe("minute_quota");
    expect(c.retryAfterMs).toBe(17_000);
  });

  it("detects schema-too-complex 400 errors so the call can retry in JSON mode", () => {
    const err = new Error(
      '{"error":{"code":400,"message":"The specified schema produces a constraint that has too many states for serving.","status":"INVALID_ARGUMENT"}}'
    );
    expect(classifyGeminiError(err).kind).toBe("schema_too_complex");
  });

  it("treats request timeouts and network resets as transient", () => {
    const abort = new Error("The operation was aborted due to timeout");
    abort.name = "TimeoutError";
    expect(classifyGeminiError(abort).kind).toBe("timeout");
    expect(classifyGeminiError(new Error("fetch failed")).kind).toBe("timeout");
  });
});
