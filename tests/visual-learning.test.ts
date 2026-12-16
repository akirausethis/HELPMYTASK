import { describe, expect, it } from "vitest";
import { estimateVisualLearningCostUsd } from "../packages/core/src";
import {
  buildSrtSubtitles,
  compileVisualScenePrompt,
  sanitizeStoryboardCitations,
} from "../packages/ai/src";
import { renderEditorialSlidePng } from "../apps/worker/src/media/visual-renderer";

describe("Phase 7 AI Visual Learning storyboard, slides, subtitles & cost", () => {
  it("renders a valid PNG slide frame for Narrated Slide Alternative", () => {
    const png = renderEditorialSlidePng({
      sceneIndex: 0,
      totalScenes: 4,
      title: "Pembagian Kekuasaan Negara",
      onScreenText: "Legislatif · Eksekutif · Yudikatif",
      narrationSummary:
        "Kekuasaan negara dibagi untuk mencegah pemusatan wewenang.",
      citationLabel: "Source: p.1",
      aspectRatio: "16:9",
    });

    expect(png.slice(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(png.byteLength).toBeGreaterThan(2000);
  });

  it("generates accurate cumulative SRT subtitle timestamps", () => {
    const srt = buildSrtSubtitles([
      { sceneIndex: 0, durationSec: 5.5, text: "First concept." },
      { sceneIndex: 1, durationSec: 4.5, text: "Second concept." },
    ]);

    expect(srt).toContain("00:00:00,000 --> 00:00:05,500");
    expect(srt).toContain("00:00:05,500 --> 00:00:10,000");
  });

  it("estimates zero video generation cost for narrated slide alternative and sanitizes citations", () => {
    const docId = "11111111-1111-4111-8111-111111111111";
    const fakeDocId = "99999999-9999-4999-8999-999999999999";

    const slideCost = estimateVisualLearningCostUsd({
      scenes: [
        { durationSec: 10, narrationText: "Hello world" },
        { durationSec: 10, narrationText: "Second scene" },
      ],
      renderMode: "narrated_slides_fallback",
    });
    expect(slideCost.estimatedVideoCostUsd).toBe(0);

    const videoCost = estimateVisualLearningCostUsd({
      scenes: [{ durationSec: 10, narrationText: "Hello world" }],
      renderMode: "ai_video",
    });
    expect(videoCost.estimatedVideoCostUsd).toBeGreaterThan(0);

    const sanitized = sanitizeStoryboardCitations(
      {
        learningOutline: {
          coreObjective: "Explain constitutional balance.",
          logicalProgression: ["Intro", "Mechanism"],
        },
        characterAndStyleBible: {
          palette: "Warm paper & forest green",
          visualMotif: "Clean geometric nodes",
          consistencyNotes: "Keep node labels simple",
        },
        scenes: [
          {
            sceneIndex: 0,
            title: "Intro",
            durationSec: 8,
            visualPrompt: "Minimal diagram of three equal pillars.",
            narrationText: "Three branches balance authority.",
            onScreenText: "Three Balanced Branches",
            metaphorNote: "Balanced scale",
            sourceCitations: [
              { documentId: docId, pageNumber: 2 },
              { documentId: fakeDocId, pageNumber: 1 },
            ],
          },
          {
            sceneIndex: 1,
            title: "Summary",
            durationSec: 6,
            visualPrompt: "Recap card.",
            narrationText: "Checks prevent overreach.",
            onScreenText: "Checks & Balances",
            metaphorNote: "",
            sourceCitations: [{ documentId: docId, pageNumber: 99 }],
          },
        ],
      },
      [{ documentId: docId, pageCount: 5 }]
    );

    expect(sanitized.scenes[0]!.sourceCitations).toEqual([
      { documentId: docId, pageNumber: 2 },
    ]);
    expect(sanitized.scenes[1]!.sourceCitations).toEqual([]);

    const compiled = compileVisualScenePrompt({
      visualStyle: "editorial_diagram",
      aspectRatio: "16:9",
      styleBible: { palette: "Warm paper" },
      sceneTitle: "Intro",
      visualPrompt: "Minimal pillars",
      onScreenText: "Three Branches",
    });
    expect(compiled).toContain("editorial_diagram");
    expect(compiled).toContain("Three Branches");
  });
});
