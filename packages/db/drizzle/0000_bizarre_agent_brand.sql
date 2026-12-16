CREATE EXTENSION IF NOT EXISTS "vector";--> statement-breakpoint
CREATE TYPE "public"."extraction_method" AS ENUM('native_text', 'ocr', 'hybrid', 'unreadable');--> statement-breakpoint
CREATE TYPE "public"."generated_content_kind" AS ENUM('visual_learning', 'podcast', 'flashcard_set', 'quiz', 'assignment');--> statement-breakpoint
CREATE TYPE "public"."generated_content_status" AS ENUM('draft', 'generating', 'ready', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."ingestion_status" AS ENUM('uploading', 'uploaded', 'extracting', 'ocr_running', 'chunking', 'embedding', 'understanding', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."job_type" AS ENUM('pdf-upload-finalization', 'pdf-text-extraction', 'pdf-ocr', 'pdf-page-rendering', 'document-chunking', 'document-embedding', 'document-understanding', 'visual-storyboard', 'visual-scene-generation', 'visual-video-rendering', 'podcast-script-generation', 'podcast-audio-generation', 'flashcard-generation', 'quiz-generation', 'recall-transcription', 'recall-evaluation', 'assignment-generation', 'export-generation', 'temporary-file-cleanup');--> statement-breakpoint
CREATE TYPE "public"."language" AS ENUM('en', 'id');--> statement-breakpoint
CREATE TYPE "public"."usage_category" AS ENUM('llm_tokens', 'embedding_tokens', 'ocr_pages', 'tts_chars', 'stt_seconds', 'video_seconds', 'storage_bytes');--> statement-breakpoint
CREATE TYPE "public"."workspace_role" AS ENUM('owner', 'editor', 'viewer');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"plan_tier" text DEFAULT 'free' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"monthly_token_limit" bigint DEFAULT 500000 NOT NULL,
	"monthly_audio_minutes_limit" integer DEFAULT 30 NOT NULL,
	"monthly_video_seconds_limit" integer DEFAULT 60 NOT NULL,
	"current_period_start" timestamp with time zone DEFAULT now() NOT NULL,
	"current_period_end" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"workspace_id" uuid,
	"job_id" uuid,
	"category" "usage_category" NOT NULL,
	"provider" text NOT NULL,
	"model_id" text NOT NULL,
	"units" bigint NOT NULL,
	"estimated_cost_microusd" bigint DEFAULT 0 NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"preferred_language" "language" DEFAULT 'en' NOT NULL,
	"retention_days_audio" integer DEFAULT 30,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"page_start" integer NOT NULL,
	"page_end" integer NOT NULL,
	"chunk_index" integer NOT NULL,
	"section_heading" text,
	"content" text NOT NULL,
	"token_count" integer NOT NULL,
	"content_hash" text NOT NULL,
	"embedding" vector(1536),
	"embedding_model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_knowledge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"context_hash" text NOT NULL,
	"document_ids" jsonb NOT NULL,
	"prompt_version" text NOT NULL,
	"model_id" text NOT NULL,
	"knowledge_payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"page_number" integer NOT NULL,
	"extraction_method" "extraction_method" NOT NULL,
	"is_scanned" boolean DEFAULT false NOT NULL,
	"raw_text" text DEFAULT '' NOT NULL,
	"normalized_text" text DEFAULT '' NOT NULL,
	"char_count" integer DEFAULT 0 NOT NULL,
	"confidence_score" real,
	"preview_image_key" text,
	"tables_json" jsonb,
	"warnings_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_processing_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"stage" "job_type" NOT NULL,
	"inngest_run_id" text,
	"idempotency_key" text NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"progress_pct" integer DEFAULT 0 NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"error_detail" jsonb,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"uploaded_by" text NOT NULL,
	"title" text NOT NULL,
	"original_filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"file_size_bytes" bigint NOT NULL,
	"sha256_hash" text,
	"storage_key" text NOT NULL,
	"page_count" integer,
	"detected_language" text,
	"ingestion_status" "ingestion_status" DEFAULT 'uploading' NOT NULL,
	"error_code" text,
	"error_message" text,
	"ocr_pages_count" integer DEFAULT 0 NOT NULL,
	"knowledge_version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" "workspace_role" DEFAULT 'owner' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"default_language" "language" DEFAULT 'en' NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "generated_content_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generated_content_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"page_ranges" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "generated_contents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"kind" "generated_content_kind" NOT NULL,
	"title" text NOT NULL,
	"language" "language" DEFAULT 'en' NOT NULL,
	"status" "generated_content_status" DEFAULT 'draft' NOT NULL,
	"prompt_version" text NOT NULL,
	"model_id" text,
	"config_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"generated_content_id" uuid,
	"recall_session_id" uuid,
	"job_type" "job_type" NOT NULL,
	"inngest_event_id" text,
	"idempotency_key" text NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"progress_pct" integer DEFAULT 0 NOT NULL,
	"current_step" text,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"error_detail" jsonb,
	"cancellation_requested_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "podcast_audio_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"podcast_script_id" uuid NOT NULL,
	"script_version" integer NOT NULL,
	"storage_key" text NOT NULL,
	"duration_sec" real NOT NULL,
	"mime_type" text NOT NULL,
	"file_size_bytes" bigint NOT NULL,
	"speaking_speed" real DEFAULT 1 NOT NULL,
	"provider_id" text NOT NULL,
	"model_id" text NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "podcast_scripts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generated_content_id" uuid NOT NULL,
	"format" text NOT NULL,
	"speaker_count" integer DEFAULT 2 NOT NULL,
	"speakers_json" jsonb NOT NULL,
	"segments_json" jsonb NOT NULL,
	"total_estimated_sec" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visual_scenes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storyboard_id" uuid NOT NULL,
	"scene_index" integer NOT NULL,
	"title" text NOT NULL,
	"duration_sec" real NOT NULL,
	"visual_prompt" text NOT NULL,
	"narration_text" text NOT NULL,
	"on_screen_text" text DEFAULT '' NOT NULL,
	"source_citations_json" jsonb NOT NULL,
	"scene_video_key" text,
	"scene_slide_image_key" text,
	"scene_audio_key" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visual_storyboards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generated_content_id" uuid NOT NULL,
	"outline_json" jsonb NOT NULL,
	"visual_style" text NOT NULL,
	"aspect_ratio" text DEFAULT '16:9' NOT NULL,
	"target_duration_sec" integer DEFAULT 120 NOT NULL,
	"audience_level" text DEFAULT 'university' NOT NULL,
	"explanation_depth" text DEFAULT 'balanced' NOT NULL,
	"narration_style" text DEFAULT 'clear_educator' NOT NULL,
	"subtitle_enabled" boolean DEFAULT true NOT NULL,
	"render_mode" text DEFAULT 'ai_video' NOT NULL,
	"character_bible_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visual_video_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storyboard_id" uuid NOT NULL,
	"render_type" text NOT NULL,
	"storage_key" text NOT NULL,
	"subtitle_srt_key" text,
	"duration_sec" real NOT NULL,
	"resolution" text NOT NULL,
	"file_size_bytes" bigint NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flashcard_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generated_content_id" uuid NOT NULL,
	"card_count" integer DEFAULT 0 NOT NULL,
	"scheduling_algorithm" text DEFAULT 'sm2' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flashcards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"flashcard_set_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"card_type" text DEFAULT 'basic' NOT NULL,
	"front" text NOT NULL,
	"back" text NOT NULL,
	"explanation" text DEFAULT '' NOT NULL,
	"difficulty" text DEFAULT 'medium' NOT NULL,
	"topic" text DEFAULT '' NOT NULL,
	"learning_objective" text DEFAULT '' NOT NULL,
	"source_document_id" uuid,
	"source_page" integer,
	"position" integer DEFAULT 0 NOT NULL,
	"sm2_repetitions" integer DEFAULT 0 NOT NULL,
	"sm2_interval_days" integer DEFAULT 0 NOT NULL,
	"sm2_ease_factor" real DEFAULT 2.5 NOT NULL,
	"next_review_at" timestamp with time zone,
	"last_confidence" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quiz_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"user_answer" text NOT NULL,
	"is_correct" boolean,
	"score" real,
	"feedback" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quiz_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quiz_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"score_pct" real,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "quiz_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quiz_id" uuid NOT NULL,
	"question_type" text NOT NULL,
	"prompt" text NOT NULL,
	"options_json" jsonb,
	"correct_answer" text NOT NULL,
	"explanation" text NOT NULL,
	"difficulty" text DEFAULT 'medium' NOT NULL,
	"topic" text DEFAULT '' NOT NULL,
	"learning_objective" text DEFAULT '' NOT NULL,
	"source_document_id" uuid,
	"source_page" integer,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quizzes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generated_content_id" uuid NOT NULL,
	"question_count" integer DEFAULT 0 NOT NULL,
	"time_limit_sec" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recall_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recall_session_id" uuid NOT NULL,
	"transcript_id" uuid NOT NULL,
	"prompt_version" text NOT NULL,
	"model_id" text NOT NULL,
	"overall_score" real NOT NULL,
	"rubric_scores_json" jsonb NOT NULL,
	"correctly_explained_json" jsonb NOT NULL,
	"missing_concepts_json" jsonb NOT NULL,
	"incorrect_explanations_json" jsonb NOT NULL,
	"omitted_terminology_json" jsonb NOT NULL,
	"unsupported_statements_json" jsonb NOT NULL,
	"suggested_corrections_json" jsonb NOT NULL,
	"topics_to_review_json" jsonb NOT NULL,
	"follow_up_plan_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recall_recordings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recall_session_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"duration_sec" real NOT NULL,
	"file_size_bytes" bigint NOT NULL,
	"retained_until" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recall_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"study_session_id" uuid NOT NULL,
	"attempt_number" integer DEFAULT 1 NOT NULL,
	"parent_recall_session_id" uuid,
	"consent_confirmed_at" timestamp with time zone,
	"status" text DEFAULT 'pending_consent' NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "study_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"language" "language" DEFAULT 'en' NOT NULL,
	"selected_documents_json" jsonb NOT NULL,
	"reading_duration_sec" integer NOT NULL,
	"recall_duration_sec" integer NOT NULL,
	"hide_material_during_recall" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"reading_started_at" timestamp with time zone,
	"reading_ends_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transcript_words" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transcript_id" uuid NOT NULL,
	"word_index" integer NOT NULL,
	"word" text NOT NULL,
	"punctuated_word" text NOT NULL,
	"start_ms" integer NOT NULL,
	"end_ms" integer NOT NULL,
	"confidence" real NOT NULL,
	"is_filler" boolean DEFAULT false NOT NULL,
	"is_low_confidence" boolean DEFAULT false NOT NULL,
	"speaker_label" text,
	"user_edited_word" text
);
--> statement-breakpoint
CREATE TABLE "transcripts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recall_recording_id" uuid NOT NULL,
	"provider_id" text NOT NULL,
	"model_id" text NOT NULL,
	"language_detected" text NOT NULL,
	"verbatim_text" text NOT NULL,
	"edited_text" text,
	"mean_confidence" real NOT NULL,
	"low_confidence_word_count" integer DEFAULT 0 NOT NULL,
	"is_user_corrected" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assignment_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assignment_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"sections_json" jsonb NOT NULL,
	"references_json" jsonb NOT NULL,
	"word_count" integer DEFAULT 0 NOT NULL,
	"estimated_words_per_page" real DEFAULT 180 NOT NULL,
	"estimated_pages" real DEFAULT 0 NOT NULL,
	"remaining_words_needed" integer DEFAULT 0 NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assignment_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assignment_draft_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"action_type" text NOT NULL,
	"diff_summary" text,
	"snapshot_json" jsonb NOT NULL,
	"estimated_pages" real NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"generated_content_id" uuid,
	"title" text NOT NULL,
	"language" "language" DEFAULT 'id' NOT NULL,
	"min_pages" real DEFAULT 2 NOT NULL,
	"max_pages" real DEFAULT 4 NOT NULL,
	"paper_size" text DEFAULT 'double_folio' NOT NULL,
	"folio_layout" text DEFAULT 'double_folio_folded' NOT NULL,
	"is_double_sided" boolean DEFAULT true NOT NULL,
	"margins_json" jsonb NOT NULL,
	"handwriting_size" text DEFAULT 'medium' NOT NULL,
	"line_spacing" text DEFAULT 'normal' NOT NULL,
	"writing_density" text DEFAULT 'balanced' NOT NULL,
	"academic_tone" text DEFAULT 'formal' NOT NULL,
	"explanation_depth" text DEFAULT 'thorough' NOT NULL,
	"required_sections_json" jsonb NOT NULL,
	"citation_style" text DEFAULT 'apa' NOT NULL,
	"lecturer_requirements" text,
	"estimation_config_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_knowledge" ADD CONSTRAINT "document_knowledge_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_pages" ADD CONSTRAINT "document_pages_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_processing_jobs" ADD CONSTRAINT "document_processing_jobs_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_processing_jobs" ADD CONSTRAINT "document_processing_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_processing_jobs" ADD CONSTRAINT "document_processing_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_content_sources" ADD CONSTRAINT "generated_content_sources_generated_content_id_generated_contents_id_fk" FOREIGN KEY ("generated_content_id") REFERENCES "public"."generated_contents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_content_sources" ADD CONSTRAINT "generated_content_sources_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_contents" ADD CONSTRAINT "generated_contents_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_contents" ADD CONSTRAINT "generated_contents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_jobs" ADD CONSTRAINT "media_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_jobs" ADD CONSTRAINT "media_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_jobs" ADD CONSTRAINT "media_jobs_generated_content_id_generated_contents_id_fk" FOREIGN KEY ("generated_content_id") REFERENCES "public"."generated_contents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_audio_assets" ADD CONSTRAINT "podcast_audio_assets_podcast_script_id_podcast_scripts_id_fk" FOREIGN KEY ("podcast_script_id") REFERENCES "public"."podcast_scripts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_scripts" ADD CONSTRAINT "podcast_scripts_generated_content_id_generated_contents_id_fk" FOREIGN KEY ("generated_content_id") REFERENCES "public"."generated_contents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visual_scenes" ADD CONSTRAINT "visual_scenes_storyboard_id_visual_storyboards_id_fk" FOREIGN KEY ("storyboard_id") REFERENCES "public"."visual_storyboards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visual_storyboards" ADD CONSTRAINT "visual_storyboards_generated_content_id_generated_contents_id_fk" FOREIGN KEY ("generated_content_id") REFERENCES "public"."generated_contents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visual_video_assets" ADD CONSTRAINT "visual_video_assets_storyboard_id_visual_storyboards_id_fk" FOREIGN KEY ("storyboard_id") REFERENCES "public"."visual_storyboards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcard_sets" ADD CONSTRAINT "flashcard_sets_generated_content_id_generated_contents_id_fk" FOREIGN KEY ("generated_content_id") REFERENCES "public"."generated_contents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcards" ADD CONSTRAINT "flashcards_flashcard_set_id_flashcard_sets_id_fk" FOREIGN KEY ("flashcard_set_id") REFERENCES "public"."flashcard_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcards" ADD CONSTRAINT "flashcards_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcards" ADD CONSTRAINT "flashcards_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_attempt_id_quiz_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."quiz_attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_question_id_quiz_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."quiz_questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_quiz_id_quizzes_id_fk" FOREIGN KEY ("quiz_id") REFERENCES "public"."quizzes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_quiz_id_quizzes_id_fk" FOREIGN KEY ("quiz_id") REFERENCES "public"."quizzes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_generated_content_id_generated_contents_id_fk" FOREIGN KEY ("generated_content_id") REFERENCES "public"."generated_contents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recall_evaluations" ADD CONSTRAINT "recall_evaluations_recall_session_id_recall_sessions_id_fk" FOREIGN KEY ("recall_session_id") REFERENCES "public"."recall_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recall_evaluations" ADD CONSTRAINT "recall_evaluations_transcript_id_transcripts_id_fk" FOREIGN KEY ("transcript_id") REFERENCES "public"."transcripts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recall_recordings" ADD CONSTRAINT "recall_recordings_recall_session_id_recall_sessions_id_fk" FOREIGN KEY ("recall_session_id") REFERENCES "public"."recall_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recall_sessions" ADD CONSTRAINT "recall_sessions_study_session_id_study_sessions_id_fk" FOREIGN KEY ("study_session_id") REFERENCES "public"."study_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_sessions" ADD CONSTRAINT "study_sessions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_sessions" ADD CONSTRAINT "study_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transcript_words" ADD CONSTRAINT "transcript_words_transcript_id_transcripts_id_fk" FOREIGN KEY ("transcript_id") REFERENCES "public"."transcripts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transcripts" ADD CONSTRAINT "transcripts_recall_recording_id_recall_recordings_id_fk" FOREIGN KEY ("recall_recording_id") REFERENCES "public"."recall_recordings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_drafts" ADD CONSTRAINT "assignment_drafts_assignment_id_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_revisions" ADD CONSTRAINT "assignment_revisions_assignment_draft_id_assignment_drafts_id_fk" FOREIGN KEY ("assignment_draft_id") REFERENCES "public"."assignment_drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_generated_content_id_generated_contents_id_fk" FOREIGN KEY ("generated_content_id") REFERENCES "public"."generated_contents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_user_id_idx" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_provider_account_unique_idx" ON "accounts" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_unique_idx" ON "sessions" USING btree ("token");--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_user_id_unique_idx" ON "subscriptions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "usage_records_user_created_idx" ON "usage_records" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "usage_records_workspace_created_idx" ON "usage_records" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique_idx" ON "users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "verifications_identifier_idx" ON "verifications" USING btree ("identifier");--> statement-breakpoint
CREATE UNIQUE INDEX "document_chunks_doc_index_unique_idx" ON "document_chunks" USING btree ("document_id","chunk_index");--> statement-breakpoint
CREATE INDEX "document_chunks_ws_doc_idx" ON "document_chunks" USING btree ("workspace_id","document_id");--> statement-breakpoint
CREATE INDEX "document_chunks_embedding_hnsw_idx" ON "document_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "document_knowledge_ws_hash_version_unique_idx" ON "document_knowledge" USING btree ("workspace_id","context_hash","prompt_version");--> statement-breakpoint
CREATE UNIQUE INDEX "document_pages_doc_page_unique_idx" ON "document_pages" USING btree ("document_id","page_number");--> statement-breakpoint
CREATE INDEX "document_pages_doc_idx" ON "document_pages" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "doc_proc_jobs_idempotency_unique_idx" ON "document_processing_jobs" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "doc_proc_jobs_doc_created_idx" ON "document_processing_jobs" USING btree ("document_id","created_at");--> statement-breakpoint
CREATE INDEX "doc_proc_jobs_status_idx" ON "document_processing_jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "documents_ws_status_idx" ON "documents" USING btree ("workspace_id","ingestion_status");--> statement-breakpoint
CREATE INDEX "documents_ws_hash_idx" ON "documents" USING btree ("workspace_id","sha256_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_members_ws_user_unique_idx" ON "workspace_members" USING btree ("workspace_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_members_user_idx" ON "workspace_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "workspaces_owner_updated_idx" ON "workspaces" USING btree ("owner_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "generated_content_sources_unique_idx" ON "generated_content_sources" USING btree ("generated_content_id","document_id");--> statement-breakpoint
CREATE INDEX "generated_contents_ws_kind_created_idx" ON "generated_contents" USING btree ("workspace_id","kind","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "media_jobs_idempotency_unique_idx" ON "media_jobs" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "media_jobs_ws_status_created_idx" ON "media_jobs" USING btree ("workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX "media_jobs_user_status_idx" ON "media_jobs" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "podcast_audio_assets_script_current_idx" ON "podcast_audio_assets" USING btree ("podcast_script_id","is_current");--> statement-breakpoint
CREATE UNIQUE INDEX "podcast_scripts_content_unique_idx" ON "podcast_scripts" USING btree ("generated_content_id");--> statement-breakpoint
CREATE UNIQUE INDEX "visual_scenes_storyboard_idx_unique_idx" ON "visual_scenes" USING btree ("storyboard_id","scene_index");--> statement-breakpoint
CREATE UNIQUE INDEX "visual_storyboards_content_unique_idx" ON "visual_storyboards" USING btree ("generated_content_id");--> statement-breakpoint
CREATE INDEX "visual_video_assets_storyboard_current_idx" ON "visual_video_assets" USING btree ("storyboard_id","is_current");--> statement-breakpoint
CREATE UNIQUE INDEX "flashcard_sets_content_unique_idx" ON "flashcard_sets" USING btree ("generated_content_id");--> statement-breakpoint
CREATE INDEX "flashcards_set_position_idx" ON "flashcards" USING btree ("flashcard_set_id","position");--> statement-breakpoint
CREATE INDEX "flashcards_set_review_idx" ON "flashcards" USING btree ("flashcard_set_id","next_review_at");--> statement-breakpoint
CREATE UNIQUE INDEX "quiz_answers_attempt_question_unique_idx" ON "quiz_answers" USING btree ("attempt_id","question_id");--> statement-breakpoint
CREATE INDEX "quiz_attempts_quiz_user_started_idx" ON "quiz_attempts" USING btree ("quiz_id","user_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "quiz_questions_quiz_pos_unique_idx" ON "quiz_questions" USING btree ("quiz_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "quizzes_content_unique_idx" ON "quizzes" USING btree ("generated_content_id");--> statement-breakpoint
CREATE INDEX "recall_evaluations_session_created_idx" ON "recall_evaluations" USING btree ("recall_session_id","created_at");--> statement-breakpoint
CREATE INDEX "recall_recordings_session_idx" ON "recall_recordings" USING btree ("recall_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "recall_sessions_study_attempt_unique_idx" ON "recall_sessions" USING btree ("study_session_id","attempt_number");--> statement-breakpoint
CREATE INDEX "study_sessions_ws_user_created_idx" ON "study_sessions" USING btree ("workspace_id","user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "transcript_words_transcript_idx_unique_idx" ON "transcript_words" USING btree ("transcript_id","word_index");--> statement-breakpoint
CREATE INDEX "transcript_words_low_conf_idx" ON "transcript_words" USING btree ("transcript_id","is_low_confidence");--> statement-breakpoint
CREATE UNIQUE INDEX "transcripts_recording_unique_idx" ON "transcripts" USING btree ("recall_recording_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assignment_drafts_assignment_version_unique_idx" ON "assignment_drafts" USING btree ("assignment_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "assignment_revisions_draft_rev_unique_idx" ON "assignment_revisions" USING btree ("assignment_draft_id","revision_number");--> statement-breakpoint
CREATE INDEX "assignments_ws_created_idx" ON "assignments" USING btree ("workspace_id","created_at");