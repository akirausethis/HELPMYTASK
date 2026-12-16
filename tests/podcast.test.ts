import { describe, expect, it } from "vitest";
import {
  concatenateWavBuffers,
  pcm16ToWav,
  sanitizePodcastCitations,
} from "../packages/ai/src";

describe("Phase 6 AI Podcast audio utilities & citation checks", () => {
  it("wraps raw PCM16 into valid RIFF WAV and concatenates multiple audio segments", () => {
    const pcm1 = new Uint8Array(4800); // 0.1s at 24kHz mono 16-bit
    const pcm2 = new Uint8Array(4800);

    const wav1 = pcm16ToWav(pcm1, 24000, 1);
    const wav2 = pcm16ToWav(pcm2, 24000, 1);

    expect(Buffer.from(wav1.subarray(0, 4)).toString("ascii")).toBe("RIFF");
    expect(Buffer.from(wav1.subarray(8, 12)).toString("ascii")).toBe("WAVE");

    const merged = concatenateWavBuffers([wav1, wav2]);
    expect(Buffer.from(merged.subarray(0, 4)).toString("ascii")).toBe("RIFF");
    expect(merged.byteLength).toBe(44 + 4800 + 4800);
  });

  it("strips invalid source citations from podcast dialogue turns", () => {
    const docId = "11111111-1111-4111-8111-111111111111";
    const fakeDocId = "99999999-9999-4999-8999-999999999999";

    const sanitized = sanitizePodcastCitations(
      {
        speakers: [
          { id: "s1", name: "Raka", role: "Host", voiceId: "Kore" },
          { id: "s2", name: "Nadia", role: "Co-Host", voiceId: "Puck" },
        ],
        segments: [
          {
            id: "seg-1",
            speakerId: "s1",
            sectionTitle: "Pembukaan",
            timestampSec: 0,
            text: "Hari ini kita bahas hukum tata negara.",
            isIllustrativeExample: false,
            sourceRefs: [
              { documentId: docId, pageNumber: 1 },
              { documentId: fakeDocId, pageNumber: 2 },
              { documentId: docId, pageNumber: 50 },
            ],
          },
          {
            id: "seg-2",
            speakerId: "s2",
            sectionTitle: "Ilustrasi",
            timestampSec: 18,
            text: "Bayangkan konstitusi seperti aturan main sebuah liga olahraga.",
            isIllustrativeExample: true,
            sourceRefs: [],
          },
        ],
        totalEstimatedSec: 120,
      },
      [{ documentId: docId, pageCount: 3 }]
    );

    expect(sanitized.segments[0]!.sourceRefs).toEqual([
      { documentId: docId, pageNumber: 1 },
    ]);
    expect(sanitized.segments[1]!.isIllustrativeExample).toBe(true);
  });
});
