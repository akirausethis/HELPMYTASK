import { z } from "zod";
import { supportedLanguageSchema } from "./workspace";

export const flashcardTypeSchema = z.enum([
  "basic",
  "qa",
  "definition",
  "relationship",
  "scenario",
]);

export const quizQuestionTypeSchema = z.enum([
  "mcq",
  "true_false",
  "short_answer",
  "essay",
  "scenario",
]);

export const difficultySchema = z.enum(["easy", "medium", "hard"]);

export const confidenceRatingSchema = z.enum(["again", "hard", "good", "easy"]);

export const generateFlashcardsSchema = z.object({
  workspaceId: z.string().uuid(),
  title: z.string().trim().min(2).max(140),
  documentIds: z.array(z.string().uuid()).min(1).max(20),
  language: supportedLanguageSchema.default("en"),
  cardCount: z.number().int().min(3).max(40).default(12),
  cardTypes: z
    .array(flashcardTypeSchema)
    .min(1)
    .default(["basic", "qa", "definition", "relationship", "scenario"]),
  difficulty: z.enum(["mixed", "easy", "medium", "hard"]).default("mixed"),
});

export const manualFlashcardCreateSchema = z.object({
  flashcardSetId: z.string().uuid(),
  cardType: flashcardTypeSchema.default("basic"),
  front: z.string().trim().min(2).max(1000),
  back: z.string().trim().min(1).max(2000),
  explanation: z.string().trim().max(2000).default(""),
  difficulty: difficultySchema.default("medium"),
  topic: z.string().trim().max(160).default("General"),
  learningObjective: z.string().trim().max(300).default(""),
  sourceDocumentId: z.string().uuid().nullable().optional(),
  sourcePage: z.number().int().min(1).nullable().optional(),
});

export const flashcardPatchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("edit-card"),
    cardId: z.string().uuid(),
    cardType: flashcardTypeSchema.optional(),
    front: z.string().trim().min(2).max(1000).optional(),
    back: z.string().trim().min(1).max(2000).optional(),
    explanation: z.string().trim().max(2000).optional(),
    difficulty: difficultySchema.optional(),
    topic: z.string().trim().max(160).optional(),
    learningObjective: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("rate-card"),
    cardId: z.string().uuid(),
    confidence: confidenceRatingSchema,
  }),
]);

export const generateQuizSchema = z.object({
  workspaceId: z.string().uuid(),
  title: z.string().trim().min(2).max(140),
  documentIds: z.array(z.string().uuid()).min(1).max(20),
  language: supportedLanguageSchema.default("en"),
  questionCount: z.number().int().min(3).max(30).default(10),
  questionTypes: z
    .array(quizQuestionTypeSchema)
    .min(1)
    .default(["mcq", "true_false", "short_answer", "scenario"]),
  difficulty: z.enum(["mixed", "easy", "medium", "hard"]).default("mixed"),
  timeLimitSec: z.number().int().min(60).max(7200).nullable().optional(),
});

export const submitQuizAttemptSchema = z.object({
  quizId: z.string().uuid(),
  answers: z
    .array(
      z.object({
        questionId: z.string().uuid(),
        userAnswer: z.string().trim().max(4000),
      })
    )
    .min(1),
});

export const generatedFlashcardOutputSchema = z.object({
  cards: z.array(
    z.object({
      cardType: flashcardTypeSchema,
      front: z.string().min(3),
      back: z.string().min(1),
      explanation: z.string().min(1),
      difficulty: difficultySchema,
      topic: z.string().min(1),
      learningObjective: z.string().min(1),
      sourceDocumentId: z.string().uuid(),
      sourcePage: z.number().int().min(1),
    })
  ),
});

export const generatedQuizOutputSchema = z.object({
  questions: z.array(
    z.object({
      questionType: quizQuestionTypeSchema,
      prompt: z.string().min(5),
      options: z.array(z.string()).nullable(),
      correctAnswer: z.string().min(1),
      explanation: z.string().min(1),
      difficulty: difficultySchema,
      topic: z.string().min(1),
      learningObjective: z.string().min(1),
      sourceDocumentId: z.string().uuid(),
      sourcePage: z.number().int().min(1),
    })
  ),
});
