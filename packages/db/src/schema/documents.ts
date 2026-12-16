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
  vector,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import {
  extractionMethodEnum,
  ingestionStatusEnum,
  jobStatusEnum,
  jobTypeEnum,
  languageEnum,
  workspaceRoleEnum,
} from "./enums";
import { users } from "./auth";

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    defaultLanguage: languageEnum("default_language").notNull().default("en"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("workspaces_owner_updated_idx").on(table.ownerId, table.updatedAt)]
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: workspaceRoleEnum("role").notNull().default("owner"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("workspace_members_ws_user_unique_idx").on(
      table.workspaceId,
      table.userId
    ),
    index("workspace_members_user_idx").on(table.userId),
  ]
);

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    originalFilename: text("original_filename").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    sha256Hash: text("sha256_hash"),
    storageKey: text("storage_key").notNull(),
    pageCount: integer("page_count"),
    detectedLanguage: text("detected_language"),
    ingestionStatus: ingestionStatusEnum("ingestion_status")
      .notNull()
      .default("uploading"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    ocrPagesCount: integer("ocr_pages_count").notNull().default(0),
    knowledgeVersion: integer("knowledge_version").notNull().default(1),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("documents_ws_status_idx").on(table.workspaceId, table.ingestionStatus),
    index("documents_ws_hash_idx").on(table.workspaceId, table.sha256Hash),
  ]
);

export const documentPages = pgTable(
  "document_pages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    pageNumber: integer("page_number").notNull(),
    extractionMethod: extractionMethodEnum("extraction_method").notNull(),
    isScanned: boolean("is_scanned").notNull().default(false),
    rawText: text("raw_text").notNull().default(""),
    normalizedText: text("normalized_text").notNull().default(""),
    charCount: integer("char_count").notNull().default(0),
    confidenceScore: real("confidence_score"),
    previewImageKey: text("preview_image_key"),
    tablesJson: jsonb("tables_json").$type<unknown[]>(),
    warningsJson: jsonb("warnings_json").$type<string[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("document_pages_doc_page_unique_idx").on(
      table.documentId,
      table.pageNumber
    ),
    index("document_pages_doc_idx").on(table.documentId),
  ]
);

export const documentChunks = pgTable(
  "document_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    pageStart: integer("page_start").notNull(),
    pageEnd: integer("page_end").notNull(),
    chunkIndex: integer("chunk_index").notNull(),
    sectionHeading: text("section_heading"),
    content: text("content").notNull(),
    tokenCount: integer("token_count").notNull(),
    contentHash: text("content_hash").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }),
    embeddingModel: text("embedding_model"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("document_chunks_doc_index_unique_idx").on(
      table.documentId,
      table.chunkIndex
    ),
    index("document_chunks_ws_doc_idx").on(table.workspaceId, table.documentId),
    index("document_chunks_embedding_hnsw_idx").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops")
    ),
  ]
);

export const documentKnowledge = pgTable(
  "document_knowledge",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    contextHash: text("context_hash").notNull(),
    documentIds: jsonb("document_ids").$type<string[]>().notNull(),
    promptVersion: text("prompt_version").notNull(),
    modelId: text("model_id").notNull(),
    knowledgePayload: jsonb("knowledge_payload")
      .$type<Record<string, unknown>>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("document_knowledge_ws_hash_version_unique_idx").on(
      table.workspaceId,
      table.contextHash,
      table.promptVersion
    ),
  ]
);

export const documentProcessingJobs = pgTable(
  "document_processing_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    stage: jobTypeEnum("stage").notNull(),
    inngestRunId: text("inngest_run_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    status: jobStatusEnum("status").notNull().default("queued"),
    progressPct: integer("progress_pct").notNull().default(0),
    attemptCount: integer("attempt_count").notNull().default(0),
    errorDetail: jsonb("error_detail").$type<Record<string, unknown>>(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("doc_proc_jobs_idempotency_unique_idx").on(table.idempotencyKey),
    index("doc_proc_jobs_doc_created_idx").on(table.documentId, table.createdAt),
    index("doc_proc_jobs_status_idx").on(table.status),
  ]
);
