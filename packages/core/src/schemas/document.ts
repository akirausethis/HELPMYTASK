import { z } from "zod";
import { supportedLanguageSchema } from "./workspace";

export const MAX_PDF_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB
export const MULTIPART_THRESHOLD_BYTES = 8 * 1024 * 1024; // 8 MB
export const MULTIPART_PART_SIZE_BYTES = 6 * 1024 * 1024; // 6 MB (> 5 MB S3/R2 min)

export const ingestionStatusSchema = z.enum([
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

export const documentUploadActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("init"),
    workspaceId: z.string().uuid(),
    filename: z.string().trim().min(1).max(255),
    contentType: z.literal("application/pdf"),
    fileSizeBytes: z.number().int().positive().max(MAX_PDF_FILE_SIZE_BYTES),
    title: z.string().trim().min(1).max(160).optional(),
    replaceDocumentId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal("sign-part"),
    documentId: z.string().uuid(),
    uploadId: z.string().min(1),
    partNumber: z.number().int().min(1).max(10000),
  }),
  z.object({
    action: z.literal("complete"),
    documentId: z.string().uuid(),
    uploadId: z.string().min(1).optional(),
    parts: z
      .array(
        z.object({
          partNumber: z.number().int().min(1),
          etag: z.string().min(1),
        })
      )
      .optional(),
  }),
  z.object({
    action: z.literal("abort"),
    documentId: z.string().uuid(),
    uploadId: z.string().min(1).optional(),
  }),
]);

export const listDocumentsQuerySchema = z.object({
  workspaceId: z.string().uuid(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  status: ingestionStatusSchema.optional(),
  search: z.string().trim().max(120).optional(),
});

export const updateDocumentSchema = z.object({
  title: z.string().trim().min(1).max(160),
});

export const documentProcessingActionSchema = z.object({
  action: z.enum(["retry", "cancel"]),
});

export const knowledgeSynthesizeSchema = z.object({
  workspaceId: z.string().uuid(),
  documentIds: z.array(z.string().uuid()).min(1).max(20),
  language: supportedLanguageSchema.optional(),
  forceRefresh: z.boolean().optional().default(false),
});

export const knowledgeSearchQuerySchema = z.object({
  workspaceId: z.string().uuid(),
  q: z.string().trim().min(1).max(300),
  documentIds: z
    .string()
    .optional()
    .transform((val) =>
      val
        ? val
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined
    ),
  limit: z.coerce.number().int().min(1).max(30).default(10),
});

export const sourceRefSchema = z.object({
  documentId: z.string().uuid(),
  pageNumber: z.number().int().min(1),
});

export const sharedKnowledgeSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  language: z.enum(["id", "en", "mixed"]),
  executiveSummary: z.string().min(1),
  hierarchicalOutline: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      level: z.number().int().min(1).max(6),
      pageStart: z.number().int().min(1),
      pageEnd: z.number().int().min(1),
      documentId: z.string().uuid(),
    })
  ),
  mainTopics: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      summary: z.string(),
      subtopics: z.array(z.string()),
      sourceRefs: z.array(sourceRefSchema),
    })
  ),
  keyConcepts: z.array(
    z.object({
      id: z.string(),
      term: z.string(),
      definition: z.string(),
      importance: z.enum(["core", "supporting"]),
      sourceRefs: z.array(sourceRefSchema),
    })
  ),
  terminologyAndNames: z.array(
    z.object({
      termOrName: z.string(),
      category: z.enum([
        "person",
        "organization",
        "method",
        "terminology",
        "law_or_standard",
      ]),
      context: z.string(),
      sourceRefs: z.array(sourceRefSchema),
    })
  ),
  processesAndSequences: z.array(
    z.object({
      name: z.string(),
      steps: z.array(
        z.object({
          order: z.number().int().min(1),
          description: z.string(),
          sourceRefs: z.array(sourceRefSchema),
        })
      ),
    })
  ),
  conceptRelationships: z.array(
    z.object({
      fromConcept: z.string(),
      relation: z.string(),
      toConcept: z.string(),
      sourceRefs: z.array(sourceRefSchema),
    })
  ),
  importantNumbersAndFacts: z.array(
    z.object({
      statement: z.string(),
      value: z.string(),
      sourceRefs: z.array(sourceRefSchema),
    })
  ),
  unreadableOrUncertainSections: z.array(
    z.object({
      documentId: z.string().uuid(),
      pageNumber: z.number().int().min(1),
      reason: z.string(),
    })
  ),
});

export type SharedKnowledgeRepresentation = z.infer<
  typeof sharedKnowledgeSchema
>;
