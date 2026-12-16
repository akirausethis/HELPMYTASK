import { pgEnum } from "drizzle-orm/pg-core";

export const languageEnum = pgEnum("language", ["en", "id"]);

export const workspaceRoleEnum = pgEnum("workspace_role", [
  "owner",
  "editor",
  "viewer",
]);

export const ingestionStatusEnum = pgEnum("ingestion_status", [
  "uploading",
  "uploaded",
  "extracting",
  "ocr_running",
  "chunking",
  "embedding",
  "understanding",
  "ready",
  "failed",
]);

export const extractionMethodEnum = pgEnum("extraction_method", [
  "native_text",
  "ocr",
  "hybrid",
  "unreadable",
]);

export const jobStatusEnum = pgEnum("job_status", [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);

export const generatedContentKindEnum = pgEnum("generated_content_kind", [
  "visual_learning",
  "podcast",
  "flashcard_set",
  "quiz",
  "assignment",
]);

export const generatedContentStatusEnum = pgEnum("generated_content_status", [
  "draft",
  "generating",
  "ready",
  "failed",
  "cancelled",
]);

export const jobTypeEnum = pgEnum("job_type", [
  "pdf-upload-finalization",
  "pdf-text-extraction",
  "pdf-ocr",
  "pdf-page-rendering",
  "document-chunking",
  "document-embedding",
  "document-understanding",
  "visual-storyboard",
  "visual-scene-generation",
  "visual-video-rendering",
  "podcast-script-generation",
  "podcast-audio-generation",
  "flashcard-generation",
  "quiz-generation",
  "recall-transcription",
  "recall-evaluation",
  "assignment-generation",
  "export-generation",
  "temporary-file-cleanup",
]);

export const usageCategoryEnum = pgEnum("usage_category", [
  "llm_tokens",
  "embedding_tokens",
  "ocr_pages",
  "tts_chars",
  "stt_seconds",
  "video_seconds",
  "storage_bytes",
]);
