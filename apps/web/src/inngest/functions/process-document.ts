import { GeminiEmbeddingProvider } from "@helpmytask/ai";
import {
  chunkDocumentPages,
  detectDocumentLanguage,
  normalizeDocumentPages,
} from "@helpmytask/core";
import {
  and,
  documentChunks,
  documentPages,
  documentProcessingJobs,
  documents,
  eq,
  getDb,
  usageRecords,
} from "@helpmytask/db";
import { inngest } from "../client";
import { synthesizeSharedKnowledge } from "@/lib/knowledge-service";

interface WorkerExtractPage {
  pageNumber: number;
  rawText: string;
  charCount: number;
  isScanned: boolean;
  extractionMethod: "native_text" | "ocr" | "hybrid" | "unreadable";
  previewImageKey: string | null;
  tables: Array<{ rows: string[][] }>;
  warnings: string[];
}

interface WorkerExtractResponse {
  sha256Hash: string;
  byteLength: number;
  pageCount: number;
  pages: WorkerExtractPage[];
}

interface WorkerOcrResponse {
  text: string;
  tables: Array<{ title?: string; markdown: string }>;
  confidenceScore: number | null;
  unreadable: boolean;
  warnings: string[];
  providerId: string;
  modelId: string;
}

function getWorkerConfig() {
  const baseUrl = process.env.WORKER_BASE_URL || "http://localhost:4001";
  const secret = process.env.WORKER_SHARED_SECRET;
  if (!secret) {
    throw new Error("WORKER_SHARED_SECRET is not configured");
  }
  return { baseUrl, secret };
}

async function callWorker<T>(path: string, body: unknown): Promise<T> {
  const { baseUrl, secret } = getWorkerConfig();
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${secret}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    throw new Error(
      payload?.message || payload?.error || `Worker returned ${res.status}`
    );
  }

  return res.json() as Promise<T>;
}

async function recordJobStage(params: {
  documentId: string;
  workspaceId: string;
  userId: string;
  stage:
    | "pdf-upload-finalization"
    | "pdf-text-extraction"
    | "pdf-ocr"
    | "document-chunking"
    | "document-embedding"
    | "document-understanding";
  runId: string;
  status: "running" | "succeeded" | "failed" | "cancelled";
  progressPct: number;
  errorDetail?: Record<string, unknown>;
}) {
  const db = getDb();
  const idempotencyKey = `${params.documentId}:${params.stage}:${params.runId}`;
  const now = new Date();

  await db
    .insert(documentProcessingJobs)
    .values({
      documentId: params.documentId,
      workspaceId: params.workspaceId,
      userId: params.userId,
      stage: params.stage,
      inngestRunId: params.runId,
      idempotencyKey,
      status: params.status,
      progressPct: params.progressPct,
      attemptCount: 1,
      errorDetail: params.errorDetail ?? null,
      startedAt: params.status === "running" ? now : null,
      completedAt:
        params.status === "succeeded" ||
        params.status === "failed" ||
        params.status === "cancelled"
          ? now
          : null,
    })
    .onConflictDoUpdate({
      target: [documentProcessingJobs.idempotencyKey],
      set: {
        status: params.status,
        progressPct: params.progressPct,
        errorDetail: params.errorDetail ?? null,
        completedAt:
          params.status === "succeeded" ||
          params.status === "failed" ||
          params.status === "cancelled"
            ? now
            : null,
      },
    });
}

export const processDocumentFunction = inngest.createFunction(
  {
    id: "process-document",
    retries: 2,
    concurrency: { limit: 3, key: "event.data.workspaceId" },
    triggers: [{ event: "document/process.requested" }],
    onFailure: async ({ event, error }) => {
      const data = event.data.event.data as {
        documentId: string;
      };
      const db = getDb();
      await db
        .update(documents)
        .set({
          ingestionStatus: "failed",
          errorCode: "PROCESSING_FAILED",
          errorMessage: error.message.slice(0, 500),
          updatedAt: new Date(),
        })
        .where(eq(documents.id, data.documentId));
    },
  },
  async ({ event, step, runId }) => {
    const { documentId, workspaceId, userId, storageKey } = event.data as {
      documentId: string;
      workspaceId: string;
      userId: string;
      storageKey: string;
    };

    // Ownership verification inside background job
    const docRecord = await step.run("verify-ownership", async () => {
      const db = getDb();
      const [doc] = await db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.id, documentId),
            eq(documents.workspaceId, workspaceId)
          )
        )
        .limit(1);

      if (!doc || doc.deletedAt) {
        throw new Error("Document no longer exists or was deleted.");
      }
      return doc;
    });

    // Stage 1 & 2: Finalization + Native Text Extraction + Page Rendering in Isolated Worker
    const extracted = await step.run("extract-and-render-pdf", async () => {
      const db = getDb();
      await db
        .update(documents)
        .set({
          ingestionStatus: "extracting",
          errorCode: null,
          errorMessage: null,
          updatedAt: new Date(),
        })
        .where(eq(documents.id, documentId));

      await recordJobStage({
        documentId,
        workspaceId,
        userId,
        stage: "pdf-text-extraction",
        runId,
        status: "running",
        progressPct: 20,
      });

      const workerRes = await callWorker<WorkerExtractResponse>(
        "/jobs/pdf-extract",
        {
          workspaceId,
          documentId,
          storageKey,
          renderPreviews: true,
        }
      );

      await db
        .update(documents)
        .set({
          sha256Hash: workerRes.sha256Hash,
          pageCount: workerRes.pageCount,
          updatedAt: new Date(),
        })
        .where(eq(documents.id, documentId));

      await recordJobStage({
        documentId,
        workspaceId,
        userId,
        stage: "pdf-text-extraction",
        runId,
        status: "succeeded",
        progressPct: 40,
      });

      return workerRes;
    });

    // Stage 3: OCR only on pages flagged as scanned/low-text
    const pagesAfterOcr = await step.run("ocr-scanned-pages", async () => {
      const db = getDb();
      const scannedPages = extracted.pages.filter(
        (p) => p.isScanned && p.previewImageKey
      );

      if (scannedPages.length === 0) {
        return extracted.pages;
      }

      await db
        .update(documents)
        .set({ ingestionStatus: "ocr_running", updatedAt: new Date() })
        .where(eq(documents.id, documentId));

      await recordJobStage({
        documentId,
        workspaceId,
        userId,
        stage: "pdf-ocr",
        runId,
        status: "running",
        progressPct: 50,
      });

      const updatedPages = [...extracted.pages];
      let ocrCount = 0;

      for (const scanned of scannedPages) {
        if (!scanned.previewImageKey) continue;
        const ocrRes = await callWorker<WorkerOcrResponse>("/jobs/pdf-ocr", {
          previewImageKey: scanned.previewImageKey,
          pageNumber: scanned.pageNumber,
        });

        const idx = updatedPages.findIndex(
          (p) => p.pageNumber === scanned.pageNumber
        );
        if (idx >= 0) {
          const existing = updatedPages[idx]!;
          const mergedText = ocrRes.text || existing.rawText;
          updatedPages[idx] = {
            ...existing,
            rawText: mergedText,
            charCount: mergedText.length,
            extractionMethod: ocrRes.unreadable
              ? "unreadable"
              : existing.rawText.trim().length > 10
              ? "hybrid"
              : "ocr",
            tables: [
              ...existing.tables,
              ...ocrRes.tables.map((t) => ({ rows: [[t.markdown]] })),
            ],
            warnings: [...existing.warnings, ...ocrRes.warnings],
          };
          if (!ocrRes.unreadable) ocrCount += 1;
        }
      }

      await db
        .update(documents)
        .set({ ocrPagesCount: ocrCount, updatedAt: new Date() })
        .where(eq(documents.id, documentId));

      if (ocrCount > 0) {
        await db.insert(usageRecords).values({
          userId,
          workspaceId,
          category: "ocr_pages",
          provider: "worker-ocr",
          modelId: process.env.AI_MODEL_OCR || "gemini-3.8-flash",
          units: ocrCount,
          metadata: { documentId },
        });
      }

      await recordJobStage({
        documentId,
        workspaceId,
        userId,
        stage: "pdf-ocr",
        runId,
        status: "succeeded",
        progressPct: 65,
      });

      return updatedPages;
    });

    // Stage 4: Normalize, Store Pages, & Chunk with Page References
    const chunkCount = await step.run("normalize-and-chunk", async () => {
      const db = getDb();
      await db
        .update(documents)
        .set({ ingestionStatus: "chunking", updatedAt: new Date() })
        .where(eq(documents.id, documentId));

      await recordJobStage({
        documentId,
        workspaceId,
        userId,
        stage: "document-chunking",
        runId,
        status: "running",
        progressPct: 70,
      });

      const normalized = normalizeDocumentPages(
        pagesAfterOcr.map((p) => ({
          pageNumber: p.pageNumber,
          rawText: p.rawText,
          extractionMethod: p.extractionMethod,
        }))
      );

      const fullText = normalized.map((p) => p.normalizedText).join("\n");
      const detectedLang = detectDocumentLanguage(fullText);

      // Persist document_pages idempotently
      await db
        .delete(documentPages)
        .where(eq(documentPages.documentId, documentId));

      if (pagesAfterOcr.length > 0) {
        await db.insert(documentPages).values(
          pagesAfterOcr.map((p, idx) => ({
            documentId,
            pageNumber: p.pageNumber,
            extractionMethod: p.extractionMethod,
            isScanned: p.isScanned,
            rawText: p.rawText,
            normalizedText: normalized[idx]?.normalizedText ?? p.rawText,
            charCount: p.charCount,
            confidenceScore: p.extractionMethod === "native_text" ? 1 : 0.8,
            previewImageKey: p.previewImageKey,
            tablesJson: p.tables,
            warningsJson: p.warnings,
          }))
        );
      }

      const chunks = chunkDocumentPages(
        normalized.map((p) => ({
          pageNumber: p.pageNumber,
          normalizedText: p.normalizedText,
        }))
      );

      await db
        .delete(documentChunks)
        .where(eq(documentChunks.documentId, documentId));

      if (chunks.length > 0) {
        await db.insert(documentChunks).values(
          chunks.map((c) => ({
            documentId,
            workspaceId,
            pageStart: c.pageStart,
            pageEnd: c.pageEnd,
            chunkIndex: c.chunkIndex,
            sectionHeading: c.sectionHeading,
            content: c.content,
            tokenCount: c.tokenCount,
            contentHash: c.contentHash,
          }))
        );
      }

      await db
        .update(documents)
        .set({ detectedLanguage: detectedLang, updatedAt: new Date() })
        .where(eq(documents.id, documentId));

      await recordJobStage({
        documentId,
        workspaceId,
        userId,
        stage: "document-chunking",
        runId,
        status: "succeeded",
        progressPct: 80,
      });

      return chunks.length;
    });

    // Stage 5: Embeddings (when GEMINI_API_KEY is configured)
    await step.run("embed-chunks", async () => {
      if (!process.env.GEMINI_API_KEY?.trim() || chunkCount === 0) {
        return { skipped: true };
      }

      const db = getDb();
      await db
        .update(documents)
        .set({ ingestionStatus: "embedding", updatedAt: new Date() })
        .where(eq(documents.id, documentId));

      await recordJobStage({
        documentId,
        workspaceId,
        userId,
        stage: "document-embedding",
        runId,
        status: "running",
        progressPct: 85,
      });

      const rows = await db
        .select()
        .from(documentChunks)
        .where(eq(documentChunks.documentId, documentId));

      const embedder = new GeminiEmbeddingProvider();
      const { modelId, vectors, inputTokens } = await embedder.embedTexts(
        rows.map((r) => r.content)
      );

      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i]!;
        const vec = vectors[i];
        if (vec && vec.length === 1536) {
          await db
            .update(documentChunks)
            .set({ embedding: vec, embeddingModel: modelId })
            .where(eq(documentChunks.id, row.id));
        }
      }

      if (inputTokens > 0) {
        await db.insert(usageRecords).values({
          userId,
          workspaceId,
          category: "embedding_tokens",
          provider: embedder.providerId,
          modelId,
          units: inputTokens,
          metadata: { documentId },
        });
      }

      await recordJobStage({
        documentId,
        workspaceId,
        userId,
        stage: "document-embedding",
        runId,
        status: "succeeded",
        progressPct: 92,
      });

      return { embedded: rows.length };
    });

    // Stage 6: Shared Knowledge Understanding (when GEMINI_API_KEY is configured)
    await step.run("shared-knowledge-understanding", async () => {
      const db = getDb();
      if (process.env.GEMINI_API_KEY?.trim() && chunkCount > 0) {
        await db
          .update(documents)
          .set({ ingestionStatus: "understanding", updatedAt: new Date() })
          .where(eq(documents.id, documentId));

        await recordJobStage({
          documentId,
          workspaceId,
          userId,
          stage: "document-understanding",
          runId,
          status: "running",
          progressPct: 95,
        });

        await synthesizeSharedKnowledge({
          workspaceId,
          userId,
          documentIds: [documentId],
        });

        await recordJobStage({
          documentId,
          workspaceId,
          userId,
          stage: "document-understanding",
          runId,
          status: "succeeded",
          progressPct: 100,
        });
      }

      await db
        .update(documents)
        .set({
          ingestionStatus: "ready",
          knowledgeVersion: docRecord.knowledgeVersion,
          updatedAt: new Date(),
        })
        .where(eq(documents.id, documentId));
    });

    return {
      documentId,
      pageCount: extracted.pageCount,
      chunkCount,
      status: "ready",
    };
  }
);
