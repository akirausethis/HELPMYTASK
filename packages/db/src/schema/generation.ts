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
import {
  generatedContentKindEnum,
  generatedContentStatusEnum,
  jobStatusEnum,
  jobTypeEnum,
  languageEnum,
} from "./enums";
import { users } from "./auth";
import { documents, workspaces } from "./documents";

export const generatedContents = pgTable(
  "generated_contents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    kind: generatedContentKindEnum("kind").notNull(),
    title: text("title").notNull(),
    language: languageEnum("language").notNull().default("en"),
    status: generatedContentStatusEnum("status").notNull().default("draft"),
    promptVersion: text("prompt_version").notNull(),
    modelId: text("model_id"),
    configJson: jsonb("config_json").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("generated_contents_ws_kind_created_idx").on(
      table.workspaceId,
      table.kind,
      table.createdAt
    ),
  ]
);

export const generatedContentSources = pgTable(
  "generated_content_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    generatedContentId: uuid("generated_content_id")
      .notNull()
      .references(() => generatedContents.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    pageRanges: jsonb("page_ranges").$type<Array<{ start: number; end: number }>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("generated_content_sources_unique_idx").on(
      table.generatedContentId,
      table.documentId
    ),
  ]
);

export const mediaJobs = pgTable(
  "media_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    generatedContentId: uuid("generated_content_id").references(
      () => generatedContents.id,
      { onDelete: "cascade" }
    ),
    recallSessionId: uuid("recall_session_id"),
    jobType: jobTypeEnum("job_type").notNull(),
    inngestEventId: text("inngest_event_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    status: jobStatusEnum("status").notNull().default("queued"),
    progressPct: integer("progress_pct").notNull().default(0),
    currentStep: text("current_step"),
    attemptCount: integer("attempt_count").notNull().default(0),
    errorDetail: jsonb("error_detail").$type<Record<string, unknown>>(),
    cancellationRequestedAt: timestamp("cancellation_requested_at", {
      withTimezone: true,
    }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("media_jobs_idempotency_unique_idx").on(table.idempotencyKey),
    index("media_jobs_ws_status_created_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt
    ),
    index("media_jobs_user_status_idx").on(table.userId, table.status),
  ]
);

export const visualStoryboards = pgTable(
  "visual_storyboards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    generatedContentId: uuid("generated_content_id")
      .notNull()
      .references(() => generatedContents.id, { onDelete: "cascade" }),
    outlineJson: jsonb("outline_json").$type<Record<string, unknown>>().notNull(),
    visualStyle: text("visual_style").notNull(),
    aspectRatio: text("aspect_ratio").notNull().default("16:9"),
    targetDurationSec: integer("target_duration_sec").notNull().default(120),
    audienceLevel: text("audience_level").notNull().default("university"),
    explanationDepth: text("explanation_depth").notNull().default("balanced"),
    narrationStyle: text("narration_style").notNull().default("clear_educator"),
    subtitleEnabled: boolean("subtitle_enabled").notNull().default(true),
    renderMode: text("render_mode").notNull().default("ai_video"),
    characterBibleJson: jsonb("character_bible_json").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("visual_storyboards_content_unique_idx").on(
      table.generatedContentId
    ),
  ]
);

export const visualScenes = pgTable(
  "visual_scenes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    storyboardId: uuid("storyboard_id")
      .notNull()
      .references(() => visualStoryboards.id, { onDelete: "cascade" }),
    sceneIndex: integer("scene_index").notNull(),
    title: text("title").notNull(),
    durationSec: real("duration_sec").notNull(),
    visualPrompt: text("visual_prompt").notNull(),
    narrationText: text("narration_text").notNull(),
    onScreenText: text("on_screen_text").notNull().default(""),
    sourceCitationsJson: jsonb("source_citations_json")
      .$type<Array<{ documentId: string; pageNumber: number }>>()
      .notNull(),
    sceneVideoKey: text("scene_video_key"),
    sceneSlideImageKey: text("scene_slide_image_key"),
    sceneAudioKey: text("scene_audio_key"),
    status: text("status").notNull().default("pending"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("visual_scenes_storyboard_idx_unique_idx").on(
      table.storyboardId,
      table.sceneIndex
    ),
  ]
);

export const visualVideoAssets = pgTable(
  "visual_video_assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    storyboardId: uuid("storyboard_id")
      .notNull()
      .references(() => visualStoryboards.id, { onDelete: "cascade" }),
    renderType: text("render_type").notNull(),
    storageKey: text("storage_key").notNull(),
    subtitleSrtKey: text("subtitle_srt_key"),
    durationSec: real("duration_sec").notNull(),
    resolution: text("resolution").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    isCurrent: boolean("is_current").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("visual_video_assets_storyboard_current_idx").on(
      table.storyboardId,
      table.isCurrent
    ),
  ]
);

export const podcastScripts = pgTable(
  "podcast_scripts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    generatedContentId: uuid("generated_content_id")
      .notNull()
      .references(() => generatedContents.id, { onDelete: "cascade" }),
    format: text("format").notNull(),
    speakerCount: integer("speaker_count").notNull().default(2),
    speakersJson: jsonb("speakers_json").$type<unknown[]>().notNull(),
    segmentsJson: jsonb("segments_json").$type<unknown[]>().notNull(),
    totalEstimatedSec: integer("total_estimated_sec").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("podcast_scripts_content_unique_idx").on(table.generatedContentId),
  ]
);

export const podcastAudioAssets = pgTable(
  "podcast_audio_assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    podcastScriptId: uuid("podcast_script_id")
      .notNull()
      .references(() => podcastScripts.id, { onDelete: "cascade" }),
    scriptVersion: integer("script_version").notNull(),
    storageKey: text("storage_key").notNull(),
    durationSec: real("duration_sec").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    speakingSpeed: real("speaking_speed").notNull().default(1.0),
    providerId: text("provider_id").notNull(),
    modelId: text("model_id").notNull(),
    isCurrent: boolean("is_current").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("podcast_audio_assets_script_current_idx").on(
      table.podcastScriptId,
      table.isCurrent
    ),
  ]
);
