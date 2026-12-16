import { z } from "zod";
import { supportedLanguageSchema } from "./workspace";
import { sourceRefSchema } from "./document";

export const podcastFormatSchema = z.enum([
  "solo_tutor",
  "two_host",
  "teacher_student",
  "academic_discussion",
  "quick_revision",
  "deep_dive",
]);

export const podcastSpeakerSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(60),
  role: z.string().trim().min(1).max(80),
  voiceId: z.string().min(1).default("Kore"),
});

export const podcastSegmentSchema = z.object({
  id: z.string().min(1),
  speakerId: z.string().min(1),
  sectionTitle: z.string().min(1),
  timestampSec: z.number().int().min(0),
  text: z.string().min(1),
  isIllustrativeExample: z.boolean().default(false),
  sourceRefs: z.array(sourceRefSchema).default([]),
});

export const createPodcastSchema = z.object({
  workspaceId: z.string().uuid(),
  title: z.string().trim().min(2).max(160),
  documentIds: z.array(z.string().uuid()).min(1).max(20),
  language: supportedLanguageSchema.default("en"),
  format: podcastFormatSchema.default("two_host"),
  targetDurationMin: z.number().int().min(2).max(25).default(6),
  speakerCount: z.number().int().min(1).max(3).default(2),
  speakingStyle: z
    .enum(["conversational", "structured_lecture", "socratic", "energetic_brief"])
    .default("conversational"),
  explanationDepth: z.enum(["concise", "balanced", "thorough"]).default("balanced"),
  audienceLevel: z
    .enum(["high_school", "university", "graduate", "general"])
    .default("university"),
  speakingSpeed: z.number().min(0.8).max(1.3).default(1.0),
  includeIntroOutro: z.boolean().default(true),
  speakers: z.array(podcastSpeakerSchema).min(1).max(3).optional(),
});

export const generatedPodcastScriptOutputSchema = z.object({
  speakers: z.array(podcastSpeakerSchema).min(1).max(3),
  segments: z.array(podcastSegmentSchema).min(2),
  totalEstimatedSec: z.number().int().min(30),
});

export const podcastPatchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save-script"),
    podcastId: z.string().uuid(),
    speakers: z.array(podcastSpeakerSchema).min(1).max(3),
    segments: z.array(podcastSegmentSchema).min(1),
  }),
  z.object({
    action: z.literal("generate-audio"),
    podcastId: z.string().uuid(),
    speakingSpeed: z.number().min(0.8).max(1.3).optional(),
  }),
  z.object({
    action: z.literal("retry-script"),
    podcastId: z.string().uuid(),
  }),
]);
