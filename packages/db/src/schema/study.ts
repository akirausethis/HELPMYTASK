import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  bigint,
  real,
  uuid,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { languageEnum } from "./enums";
import { users } from "./auth";
import { documents, workspaces } from "./documents";
import { generatedContents } from "./generation";

export const flashcardSets = pgTable(
  "flashcard_sets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    generatedContentId: uuid("generated_content_id")
      .notNull()
      .references(() => generatedContents.id, { onDelete: "cascade" }),
    cardCount: integer("card_count").notNull().default(0),
    schedulingAlgorithm: text("scheduling_algorithm").notNull().default("sm2"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("flashcard_sets_content_unique_idx").on(table.generatedContentId),
  ]
);

export const flashcards = pgTable(
  "flashcards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    flashcardSetId: uuid("flashcard_set_id")
      .notNull()
      .references(() => flashcardSets.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    cardType: text("card_type").notNull().default("basic"),
    front: text("front").notNull(),
    back: text("back").notNull(),
    explanation: text("explanation").notNull().default(""),
    difficulty: text("difficulty").notNull().default("medium"),
    topic: text("topic").notNull().default(""),
    learningObjective: text("learning_objective").notNull().default(""),
    sourceDocumentId: uuid("source_document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    sourcePage: integer("source_page"),
    position: integer("position").notNull().default(0),
    sm2Repetitions: integer("sm2_repetitions").notNull().default(0),
    sm2IntervalDays: integer("sm2_interval_days").notNull().default(0),
    sm2EaseFactor: real("sm2_ease_factor").notNull().default(2.5),
    nextReviewAt: timestamp("next_review_at", { withTimezone: true }),
    lastConfidence: text("last_confidence"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("flashcards_set_position_idx").on(table.flashcardSetId, table.position),
    index("flashcards_set_review_idx").on(table.flashcardSetId, table.nextReviewAt),
  ]
);

export const quizzes = pgTable(
  "quizzes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    generatedContentId: uuid("generated_content_id")
      .notNull()
      .references(() => generatedContents.id, { onDelete: "cascade" }),
    questionCount: integer("question_count").notNull().default(0),
    timeLimitSec: integer("time_limit_sec"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("quizzes_content_unique_idx").on(table.generatedContentId)]
);

export const quizQuestions = pgTable(
  "quiz_questions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quizId: uuid("quiz_id")
      .notNull()
      .references(() => quizzes.id, { onDelete: "cascade" }),
    questionType: text("question_type").notNull(),
    prompt: text("prompt").notNull(),
    optionsJson: jsonb("options_json").$type<string[]>(),
    correctAnswer: text("correct_answer").notNull(),
    explanation: text("explanation").notNull(),
    difficulty: text("difficulty").notNull().default("medium"),
    topic: text("topic").notNull().default(""),
    learningObjective: text("learning_objective").notNull().default(""),
    sourceDocumentId: uuid("source_document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    sourcePage: integer("source_page"),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("quiz_questions_quiz_pos_unique_idx").on(
      table.quizId,
      table.position
    ),
  ]
);

export const quizAttempts = pgTable(
  "quiz_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quizId: uuid("quiz_id")
      .notNull()
      .references(() => quizzes.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("in_progress"),
    scorePct: real("score_pct"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("quiz_attempts_quiz_user_started_idx").on(
      table.quizId,
      table.userId,
      table.startedAt
    ),
  ]
);

export const quizAnswers = pgTable(
  "quiz_answers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => quizAttempts.id, { onDelete: "cascade" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => quizQuestions.id, { onDelete: "cascade" }),
    userAnswer: text("user_answer").notNull(),
    isCorrect: boolean("is_correct"),
    score: real("score"),
    feedback: text("feedback"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("quiz_answers_attempt_question_unique_idx").on(
      table.attemptId,
      table.questionId
    ),
  ]
);

export const studySessions = pgTable(
  "study_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    language: languageEnum("language").notNull().default("en"),
    selectedDocumentsJson: jsonb("selected_documents_json")
      .$type<Array<{ documentId: string; pageStart?: number; pageEnd?: number }>>()
      .notNull(),
    readingDurationSec: integer("reading_duration_sec").notNull(),
    recallDurationSec: integer("recall_duration_sec").notNull(),
    hideMaterialDuringRecall: boolean("hide_material_during_recall")
      .notNull()
      .default(true),
    status: text("status").notNull().default("planned"),
    readingStartedAt: timestamp("reading_started_at", { withTimezone: true }),
    readingEndsAt: timestamp("reading_ends_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("study_sessions_ws_user_created_idx").on(
      table.workspaceId,
      table.userId,
      table.createdAt
    ),
  ]
);

export const recallSessions = pgTable(
  "recall_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    studySessionId: uuid("study_session_id")
      .notNull()
      .references(() => studySessions.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull().default(1),
    parentRecallSessionId: uuid("parent_recall_session_id"),
    consentConfirmedAt: timestamp("consent_confirmed_at", { withTimezone: true }),
    status: text("status").notNull().default("pending_consent"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("recall_sessions_study_attempt_unique_idx").on(
      table.studySessionId,
      table.attemptNumber
    ),
  ]
);

export const recallRecordings = pgTable(
  "recall_recordings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recallSessionId: uuid("recall_session_id")
      .notNull()
      .references(() => recallSessions.id, { onDelete: "cascade" }),
    storageKey: text("storage_key").notNull(),
    mimeType: text("mime_type").notNull(),
    durationSec: real("duration_sec").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    retainedUntil: timestamp("retained_until", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("recall_recordings_session_idx").on(table.recallSessionId)]
);

export const transcripts = pgTable(
  "transcripts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recallRecordingId: uuid("recall_recording_id")
      .notNull()
      .references(() => recallRecordings.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    modelId: text("model_id").notNull(),
    languageDetected: text("language_detected").notNull(),
    verbatimText: text("verbatim_text").notNull(),
    editedText: text("edited_text"),
    meanConfidence: real("mean_confidence").notNull(),
    lowConfidenceWordCount: integer("low_confidence_word_count")
      .notNull()
      .default(0),
    isUserCorrected: boolean("is_user_corrected").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("transcripts_recording_unique_idx").on(table.recallRecordingId),
  ]
);

export const transcriptWords = pgTable(
  "transcript_words",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    transcriptId: uuid("transcript_id")
      .notNull()
      .references(() => transcripts.id, { onDelete: "cascade" }),
    wordIndex: integer("word_index").notNull(),
    word: text("word").notNull(),
    punctuatedWord: text("punctuated_word").notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    confidence: real("confidence").notNull(),
    isFiller: boolean("is_filler").notNull().default(false),
    isLowConfidence: boolean("is_low_confidence").notNull().default(false),
    speakerLabel: text("speaker_label"),
    userEditedWord: text("user_edited_word"),
  },
  (table) => [
    uniqueIndex("transcript_words_transcript_idx_unique_idx").on(
      table.transcriptId,
      table.wordIndex
    ),
    index("transcript_words_low_conf_idx").on(
      table.transcriptId,
      table.isLowConfidence
    ),
  ]
);

export const recallEvaluations = pgTable(
  "recall_evaluations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recallSessionId: uuid("recall_session_id")
      .notNull()
      .references(() => recallSessions.id, { onDelete: "cascade" }),
    transcriptId: uuid("transcript_id")
      .notNull()
      .references(() => transcripts.id, { onDelete: "cascade" }),
    promptVersion: text("prompt_version").notNull(),
    modelId: text("model_id").notNull(),
    overallScore: real("overall_score").notNull(),
    rubricScoresJson: jsonb("rubric_scores_json")
      .$type<Record<string, number>>()
      .notNull(),
    correctlyExplainedJson: jsonb("correctly_explained_json")
      .$type<unknown[]>()
      .notNull(),
    missingConceptsJson: jsonb("missing_concepts_json")
      .$type<unknown[]>()
      .notNull(),
    incorrectExplanationsJson: jsonb("incorrect_explanations_json")
      .$type<unknown[]>()
      .notNull(),
    omittedTerminologyJson: jsonb("omitted_terminology_json")
      .$type<unknown[]>()
      .notNull(),
    unsupportedStatementsJson: jsonb("unsupported_statements_json")
      .$type<unknown[]>()
      .notNull(),
    suggestedCorrectionsJson: jsonb("suggested_corrections_json")
      .$type<unknown[]>()
      .notNull(),
    topicsToReviewJson: jsonb("topics_to_review_json")
      .$type<unknown[]>()
      .notNull(),
    followUpPlanJson: jsonb("follow_up_plan_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("recall_evaluations_session_created_idx").on(
      table.recallSessionId,
      table.createdAt
    ),
  ]
);
