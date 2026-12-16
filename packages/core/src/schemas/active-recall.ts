import { z } from "zod";
import { supportedLanguageSchema } from "./workspace";
import { sourceRefSchema } from "./document";

export const LOW_CONFIDENCE_THRESHOLD = 0.72;

export const selectedDocScopeSchema = z.object({
  documentId: z.string().uuid(),
  pageStart: z.number().int().min(1).optional(),
  pageEnd: z.number().int().min(1).optional(),
});

export const createStudySessionSchema = z.object({
  workspaceId: z.string().uuid(),
  title: z.string().trim().min(2).max(140),
  language: supportedLanguageSchema.default("en"),
  selectedDocuments: z.array(selectedDocScopeSchema).min(1).max(20),
  readingDurationSec: z.number().int().min(30).max(7200).default(600),
  recallDurationSec: z.number().int().min(30).max(3600).default(300),
  hideMaterialDuringRecall: z.boolean().default(true),
});

export const activeRecallActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start-reading"),
    studySessionId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("enter-recall"),
    studySessionId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("confirm-consent"),
    recallSessionId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("init-recording-upload"),
    recallSessionId: z.string().uuid(),
    mimeType: z.string().min(3).max(100),
    fileSizeBytes: z.number().int().positive().max(150 * 1024 * 1024),
  }),
  z.object({
    action: z.literal("complete-recording"),
    recallSessionId: z.string().uuid(),
    recordingId: z.string().uuid(),
    durationSec: z.number().min(0.5).max(7200),
  }),
  z.object({
    action: z.literal("trigger-evaluation"),
    recallSessionId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("create-second-recall"),
    parentRecallSessionId: z.string().uuid(),
  }),
]);

export const updateTranscriptSchema = z.object({
  transcriptId: z.string().uuid(),
  editedText: z.string().trim().min(1).max(100000).optional(),
  wordEdits: z
    .array(
      z.object({
        wordId: z.string().uuid(),
        userEditedWord: z.string().trim().min(1).max(100),
      })
    )
    .optional(),
  reEvaluate: z.boolean().optional().default(false),
});

export const recallEvaluationOutputSchema = z.object({
  overallScore: z.number().min(0).max(100),
  rubricScores: z.object({
    conceptualAccuracy: z.number().min(0).max(100),
    topicCoverage: z.number().min(0).max(100),
    missingConceptsScore: z.number().min(0).max(100),
    misconceptionsScore: z.number().min(0).max(100),
    explanationClarity: z.number().min(0).max(100),
    logicalStructure: z.number().min(0).max(100),
    terminologyAccuracy: z.number().min(0).max(100),
    relationshipExplanation: z.number().min(0).max(100),
    unsupportedStatementsScore: z.number().min(0).max(100),
  }),
  correctlyExplained: z.array(
    z.object({
      concept: z.string(),
      transcriptExcerpt: z.string(),
      sourceRefs: z.array(sourceRefSchema),
    })
  ),
  missingConcepts: z.array(
    z.object({
      concept: z.string(),
      importance: z.enum(["core", "supporting"]),
      sourceRefs: z.array(sourceRefSchema),
    })
  ),
  incorrectExplanations: z.array(
    z.object({
      claim: z.string(),
      transcriptExcerpt: z.string(),
      correction: z.string(),
      sourceRefs: z.array(sourceRefSchema),
    })
  ),
  omittedTerminology: z.array(
    z.object({
      term: z.string(),
      context: z.string(),
      sourceRefs: z.array(sourceRefSchema),
    })
  ),
  unsupportedStatements: z.array(
    z.object({
      statement: z.string(),
      transcriptExcerpt: z.string(),
      note: z.string(),
    })
  ),
  suggestedCorrections: z.array(z.string()),
  topicsToReview: z.array(
    z.object({
      topic: z.string(),
      sourceRefs: z.array(sourceRefSchema),
    })
  ),
  followUpPlan: z.object({
    summary: z.string(),
    suggestedReadingDurationSec: z.number().int().min(60).max(3600),
    suggestedRecallDurationSec: z.number().int().min(60).max(1800),
    focusPages: z.array(sourceRefSchema),
  }),
});

export type RecallEvaluationOutput = z.infer<typeof recallEvaluationOutputSchema>;
