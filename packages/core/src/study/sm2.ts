export type ConfidenceRating = "again" | "hard" | "good" | "easy";

export interface Sm2State {
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
}

export interface Sm2ScheduleResult extends Sm2State {
  nextReviewAt: Date;
}

const QUALITY_MAP: Record<ConfidenceRating, number> = {
  again: 1,
  hard: 3,
  good: 4,
  easy: 5,
};

/**
 * Computes the next spaced-repetition review state using the SM-2 algorithm.
 */
export function computeSm2NextReview(
  current: Sm2State,
  rating: ConfidenceRating,
  now: Date = new Date()
): Sm2ScheduleResult {
  const quality = QUALITY_MAP[rating];
  let repetitions = current.repetitions;
  let intervalDays = current.intervalDays;
  let easeFactor = current.easeFactor;

  if (quality < 3) {
    repetitions = 0;
    intervalDays = 0;
  } else {
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.round(intervalDays * easeFactor);
    }
    repetitions += 1;
  }

  // Standard SM-2 ease factor update clamped at 1.3 minimum
  const delta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
  easeFactor = Math.max(1.3, Number((easeFactor + delta).toFixed(2)));

  // For "again", schedule review in 10 minutes; for "hard" on first rep, cap at 1 day
  const nextReviewAt = new Date(now.getTime());
  if (rating === "again") {
    nextReviewAt.setMinutes(nextReviewAt.getMinutes() + 10);
  } else {
    if (rating === "hard" && intervalDays > 1) {
      intervalDays = Math.max(1, Math.round(intervalDays * 0.8));
    }
    nextReviewAt.setDate(nextReviewAt.getDate() + Math.max(1, intervalDays));
  }

  return {
    repetitions,
    intervalDays,
    easeFactor,
    nextReviewAt,
  };
}
