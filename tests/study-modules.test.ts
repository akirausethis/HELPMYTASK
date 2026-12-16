import { describe, expect, it } from "vitest";
import { computeSm2NextReview } from "../packages/core/src";
import {
  sanitizeAndDeduplicateFlashcards,
  sanitizeAndDeduplicateQuizQuestions,
} from "../packages/ai/src";

describe("Phase 3 Flashcards & Quizzes core logic", () => {
  it("computes SM-2 spaced repetition intervals accurately across ratings", () => {
    const now = new Date("2026-12-01T10:00:00Z");

    // First review "good" -> 1 day, rep 1
    const first = computeSm2NextReview(
      { repetitions: 0, intervalDays: 0, easeFactor: 2.5 },
      "good",
      now
    );
    expect(first.repetitions).toBe(1);
    expect(first.intervalDays).toBe(1);

    // Second review "good" -> 6 days, rep 2
    const second = computeSm2NextReview(first, "good", now);
    expect(second.repetitions).toBe(2);
    expect(second.intervalDays).toBe(6);

    // "again" resets repetitions and schedules 10-minute re-review
    const reset = computeSm2NextReview(second, "again", now);
    expect(reset.repetitions).toBe(0);
    expect(reset.intervalDays).toBe(0);
    expect(reset.nextReviewAt.getTime() - now.getTime()).toBe(10 * 60 * 1000);
  });

  it("deduplicates flashcards and strips cards with out-of-range page citations", () => {
    const docId = "11111111-1111-4111-8111-111111111111";
    const fakeDocId = "99999999-9999-4999-8999-999999999999";

    const result = sanitizeAndDeduplicateFlashcards(
      [
        {
          cardType: "definition",
          front: "What is separation of powers?",
          back: "Division of governmental authority into legislative, executive, and judicial branches.",
          explanation: "Prevents concentration of power.",
          difficulty: "medium",
          topic: "Constitutional Law",
          learningObjective: "Define separation of powers",
          sourceDocumentId: docId,
          sourcePage: 2,
        },
        {
          cardType: "definition",
          front: "What is separation of powers?",
          back: "Duplicate phrasing",
          explanation: "Duplicate.",
          difficulty: "easy",
          topic: "Constitutional Law",
          learningObjective: "Duplicate",
          sourceDocumentId: docId,
          sourcePage: 2,
        },
        {
          cardType: "basic",
          front: "Invalid page card",
          back: "Should be dropped",
          explanation: "Page 99 out of bounds",
          difficulty: "easy",
          topic: "Test",
          learningObjective: "Test",
          sourceDocumentId: docId,
          sourcePage: 99,
        },
        {
          cardType: "basic",
          front: "Invalid doc card",
          back: "Should be dropped",
          explanation: "Wrong doc ID",
          difficulty: "easy",
          topic: "Test",
          learningObjective: "Test",
          sourceDocumentId: fakeDocId,
          sourcePage: 1,
        },
      ],
      [{ documentId: docId, pageCount: 5 }]
    );

    expect(result).toHaveLength(1);
    expect(result[0]!.front).toBe("What is separation of powers?");
  });

  it("deduplicates quiz questions and normalizes true_false options in Indonesian", () => {
    const docId = "11111111-1111-4111-8111-111111111111";

    const questions = sanitizeAndDeduplicateQuizQuestions(
      [
        {
          questionType: "true_false",
          prompt: "Kedaulatan berada di tangan rakyat menurut UUD 1945.",
          options: ["True", "False"],
          correctAnswer: "True",
          explanation: "Pasal 1 ayat 2 UUD 1945.",
          difficulty: "easy",
          topic: "UUD 1945",
          learningObjective: "Mengidentifikasi dasar kedaulatan",
          sourceDocumentId: docId,
          sourcePage: 1,
        },
        {
          questionType: "mcq",
          prompt: "Siapa pemegang kekuasaan eksekutif?",
          options: ["Presiden", "MA", "DPR", "BPK"],
          correctAnswer: "Presiden",
          explanation: "Kekuasaan pemerintahan dipegang Presiden.",
          difficulty: "medium",
          topic: "Lembaga Negara",
          learningObjective: "Membedakan lembaga negara",
          sourceDocumentId: docId,
          sourcePage: 2,
        },
        {
          questionType: "mcq",
          prompt: "Siapa pemegang kekuasaan eksekutif?",
          options: ["Presiden", "MA", "DPR", "BPK"],
          correctAnswer: "Presiden",
          explanation: "Duplicate",
          difficulty: "medium",
          topic: "Lembaga Negara",
          learningObjective: "Duplicate",
          sourceDocumentId: docId,
          sourcePage: 2,
        },
      ],
      [{ documentId: docId, pageCount: 3 }],
      "id"
    );

    expect(questions).toHaveLength(2);
    expect(questions[0]!.options).toEqual(["Benar", "Salah"]);
    expect(questions[0]!.correctAnswer).toBe("Benar");
  });
});
