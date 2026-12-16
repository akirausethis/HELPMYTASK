import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { GeminiEmbeddingProvider, GeminiOcrProvider } from "@helpmytask/ai";
import {
  assessTextQuality,
  chunkDocumentPages,
  detectDocumentLanguage,
  isInngestEnabled,
  normalizeDocumentPages,
  stripCorruptedGlyphs,
  type PageEstimationResult,
} from "@helpmytask/core";
import { resolveProjectRoot } from "@helpmytask/core/server";
import {
  and,
  documentChunks,
  documentPages,
  documentProcessingJobs,
  documents,
  ensureDbReady,
  eq,
  generatedContents,
  getDb,
  mediaJobs,
  usageRecords,
} from "@helpmytask/db";
import {
  buildWorkspaceObjectKey,
  getStoredObjectBuffer,
  putStoredObjectBuffer,
} from "@helpmytask/storage";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { inngest } from "@/inngest/client";
import {
  runAssignmentLocally,
  runFlashcardsLocally,
  runPodcastAudioLocally,
  runPodcastScriptLocally,
  runQuizLocally,
  runRecallEvaluationLocally,
  runRecallTranscriptionLocally,
  runVisualRenderLocally,
  runVisualStoryboardLocally,
} from "@/lib/local-ai-runners";

const globalForDocJobs = globalThis as unknown as {
  __helpmytaskActiveDocJobs?: Set<string>;
};

function getActiveDocJobs(): Set<string> {
  if (!globalForDocJobs.__helpmytaskActiveDocJobs) {
    globalForDocJobs.__helpmytaskActiveDocJobs = new Set();
  }
  return globalForDocJobs.__helpmytaskActiveDocJobs;
}

interface LocalExtractedPage {
  pageNumber: number;
  rawText: string;
  charCount: number;
  isScanned: boolean;
  extractionMethod: "native_text" | "ocr" | "hybrid" | "unreadable";
  previewImageKey: string | null;
  tables: Array<{ rows: string[][] }>;
  warnings: string[];
  /** Original corrupted embedded text layer, kept only as a last-resort fallback */
  corruptedNativeText?: string;
  lowConfidence?: boolean;
}

function reconstructTextFromPdfItems(items: unknown[]): string {
  const positioned: Array<{ str: string; x: number; y: number }> = [];
  for (const item of items) {
    if (
      item &&
      typeof item === "object" &&
      "str" in item &&
      "transform" in item &&
      typeof (item as { str: unknown }).str === "string" &&
      Array.isArray((item as { transform: unknown }).transform)
    ) {
      const typed = item as { str: string; transform: number[] };
      if (!typed.str.trim()) continue;
      positioned.push({
        str: typed.str,
        x: typed.transform[4] ?? 0,
        y: typed.transform[5] ?? 0,
      });
    }
  }

  if (positioned.length === 0) return "";
  positioned.sort((a, b) => b.y - a.y || a.x - b.x);

  const lines: Array<Array<{ str: string; x: number; y: number }>> = [];
  for (const tok of positioned) {
    const last = lines[lines.length - 1];
    if (last && last[0] && Math.abs(last[0].y - tok.y) <= 3.5) {
      last.push(tok);
    } else {
      lines.push([tok]);
    }
  }

  return lines
    .map((line) =>
      line
        .sort((a, b) => a.x - b.x)
        .map((t) => t.str)
        .join(" ")
    )
    .join("\n")
    .trim();
}

async function recordLocalDocStage(params: {
  documentId: string;
  workspaceId: string;
  userId: string;
  stage:
    | "pdf-text-extraction"
    | "pdf-ocr"
    | "document-chunking"
    | "document-embedding"
    | "document-understanding";
  runId: string;
  status: "running" | "succeeded" | "failed";
  progressPct: number;
  errorDetail?: Record<string, unknown>;
}) {
  const db = getDb();
  const idempotencyKey = `local:${params.documentId}:${params.stage}:${params.runId}`;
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
        params.status === "succeeded" || params.status === "failed" ? now : null,
    })
    .onConflictDoUpdate({
      target: [documentProcessingJobs.idempotencyKey],
      set: {
        status: params.status,
        progressPct: params.progressPct,
        errorDetail: params.errorDetail ?? null,
        completedAt:
          params.status === "succeeded" || params.status === "failed"
            ? now
            : null,
      },
    });
}

/**
 * In-process PDF extraction, preview rendering, chunking, and optional AI
 * understanding used in zero-config local mode (when Inngest is not configured).
 */
export async function processDocumentLocally(params: {
  documentId: string;
  workspaceId: string;
  userId: string;
  storageKey: string;
  force?: boolean;
}): Promise<void> {
  const { documentId, workspaceId, userId, storageKey, force } = params;
  const activeJobs = getActiveDocJobs();
  if (activeJobs.has(documentId) && !force) {
    return;
  }
  activeJobs.add(documentId);

  const runId = `local-${randomUUID().slice(0, 8)}`;

  await ensureDbReady();
  const db = getDb();

  try {
    const [doc] = await db
      .select()
      .from(documents)
      .where(
        and(eq(documents.id, documentId), eq(documents.workspaceId, workspaceId))
      )
      .limit(1);

    if (!doc || doc.deletedAt) return;

    await db
      .update(documents)
      .set({
        ingestionStatus: "extracting",
        errorCode: null,
        errorMessage: null,
        // Bump knowledge version so cached Shared Knowledge built from old/garbled text is invalidated
        knowledgeVersion: (doc.knowledgeVersion ?? 1) + 1,
        updatedAt: new Date(),
      })
      .where(eq(documents.id, documentId));

    await recordLocalDocStage({
      documentId,
      workspaceId,
      userId,
      stage: "pdf-text-extraction",
      runId,
      status: "running",
      progressPct: 10,
    });

    const bytes = await getStoredObjectBuffer(storageKey);
    const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
    if (!head.includes("%PDF-")) {
      throw new Error("Uploaded file does not have a valid %PDF- header.");
    }

    const sha256Hash = createHash("sha256").update(bytes).digest("hex");

    const [
      { createCanvas, DOMMatrix, ImageData, Path2D },
      pdfjsLib,
      pdfjsWorkerModule,
    ] = await Promise.all([
      import("@napi-rs/canvas"),
      import("pdfjs-dist/legacy/build/pdf.mjs"),
      import("pdfjs-dist/legacy/build/pdf.worker.min.mjs"),
    ]);

    // Required globals so pdfjs-dist v6 renders embedded JBIG2/JPEG2000 scanned pages cleanly
    const g = globalThis as Record<string, unknown>;
    g.DOMMatrix ??= DOMMatrix;
    g.Path2D ??= Path2D;
    g.ImageData ??= ImageData;
    g.pdfjsWorker = pdfjsWorkerModule;

    const projectRoot = resolveProjectRoot();
    const pdfjsCandidates = [
      path.join(projectRoot, "node_modules", "pdfjs-dist"),
      path.join(projectRoot, "apps", "web", "node_modules", "pdfjs-dist"),
      path.join(process.cwd(), "node_modules", "pdfjs-dist"),
    ];
    const pdfjsRoot = pdfjsCandidates.find((candidate) =>
      fs.existsSync(
        path.join(candidate, "legacy", "build", "pdf.worker.min.mjs")
      )
    );
    if (!pdfjsRoot) {
      throw new Error("Unable to locate pdfjs-dist assets directory on disk.");
    }

    pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
      path.join(pdfjsRoot, "legacy", "build", "pdf.worker.min.mjs")
    ).href;

    const pdfjsRootSlash = pdfjsRoot.replace(/\\/g, "/");
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(bytes),
      cMapUrl: `${pdfjsRootSlash}/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${pdfjsRootSlash}/standard_fonts/`,
      wasmUrl: `${pdfjsRootSlash}/wasm/`,
      verbosity: 0,
    });

    const pdfDoc = await loadingTask.promise;
    const totalPages = pdfDoc.numPages;
    const extractedPages: LocalExtractedPage[] = [];
    const previewBytesMap = new Map<number, Uint8Array>();
    const garbledPageNumbers = new Set<number>();

    try {
      for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
        const page = await pdfDoc.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const rawText = reconstructTextFromPdfItems(textContent.items);
        const charCount = rawText.length;
        const quality = assessTextQuality(rawText);
        const isGarbled = quality.isGarbled;
        const isScanned = charCount < 40;
        const needsOcr = isScanned || isGarbled;
        const warnings: string[] = [];
        if (isGarbled) {
          garbledPageNumbers.add(pageNumber);
          warnings.push(
            `Embedded PDF text layer looks corrupted (${quality.cjkChars} CJK glyphs, quality ${(quality.score * 100).toFixed(1)}%). Re-extracting with OCR.`
          );
        }

        let previewImageKey: string | null = null;
        try {
          const viewport = page.getViewport({ scale: 1.15 });
          const canvas = createCanvas(
            Math.max(1, Math.floor(viewport.width)),
            Math.max(1, Math.floor(viewport.height))
          );
          const ctx = canvas.getContext("2d");
          await page.render({
            canvas: null,
            canvasContext: ctx as unknown as CanvasRenderingContext2D,
            viewport,
          }).promise;
          const pngBytes = new Uint8Array(canvas.toBuffer("image/png"));
          canvas.width = 0;
          canvas.height = 0;

          previewImageKey = buildWorkspaceObjectKey({
            workspaceId,
            category: "document-page",
            entityId: documentId,
            filename: `page-${String(pageNumber).padStart(4, "0")}.png`,
          });

          await putStoredObjectBuffer({
            key: previewImageKey,
            body: pngBytes,
            contentType: "image/png",
          });
          if (needsOcr) {
            previewBytesMap.set(pageNumber, pngBytes);
          }
        } catch {
          warnings.push("Page preview image could not be rendered.");
        }

        page.cleanup();
        extractedPages.push({
          pageNumber,
          // Never surface corrupted glyph soup to the user or to AI prompts
          rawText: isGarbled ? "" : rawText,
          charCount: isGarbled ? 0 : charCount,
          isScanned: needsOcr,
          extractionMethod: needsOcr ? "unreadable" : "native_text",
          previewImageKey,
          tables: [],
          warnings,
          corruptedNativeText: isGarbled ? rawText : undefined,
        });
      }
    } finally {
      await loadingTask.destroy();
    }

    // If most pages carry a corrupted hidden OCR layer, the remaining "clean-looking"
    // pages come from the same broken scanner layer — re-OCR them too for consistency.
    if (
      totalPages > 0 &&
      garbledPageNumbers.size / totalPages >= 0.4
    ) {
      for (const p of extractedPages) {
        if (p.extractionMethod === "native_text") {
          p.corruptedNativeText = p.rawText;
          p.isScanned = true;
          p.extractionMethod = "unreadable";
          p.warnings.push(
            "Document-wide corrupted text layer detected; page queued for OCR."
          );
        }
      }
    }

    // Persist pageCount & initial rendered pages IMMEDIATELY so Document Viewer works right away
    await db
      .update(documents)
      .set({
        sha256Hash,
        pageCount: totalPages,
        updatedAt: new Date(),
      })
      .where(eq(documents.id, documentId));

    await db
      .delete(documentPages)
      .where(eq(documentPages.documentId, documentId));

    if (extractedPages.length > 0) {
      await db.insert(documentPages).values(
        extractedPages.map((p) => ({
          documentId,
          pageNumber: p.pageNumber,
          extractionMethod: p.extractionMethod,
          isScanned: p.isScanned,
          rawText: p.rawText,
          normalizedText: p.rawText,
          charCount: p.charCount,
          confidenceScore: p.extractionMethod === "native_text" ? 1 : 0.4,
          previewImageKey: p.previewImageKey,
          tablesJson: p.tables,
          warningsJson: p.warnings,
        }))
      );
    }

    await recordLocalDocStage({
      documentId,
      workspaceId,
      userId,
      stage: "pdf-text-extraction",
      runId,
      status: "succeeded",
      progressPct: 30,
    });

    // Stage 2: Fast Parallel Batched Gemini OCR for scanned pages (6 pages/batch, concurrency 4)
    const scannedPageNumbers = extractedPages
      .filter((p) => p.isScanned)
      .map((p) => p.pageNumber);
    let ocrPagesCount = 0;

    if (scannedPageNumbers.length > 0 && process.env.GEMINI_API_KEY?.trim()) {
      await db
        .update(documents)
        .set({ ingestionStatus: "ocr_running", updatedAt: new Date() })
        .where(eq(documents.id, documentId));

      await recordLocalDocStage({
        documentId,
        workspaceId,
        userId,
        stage: "pdf-ocr",
        runId,
        status: "running",
        progressPct: 35,
      });

      const ocrProvider = new GeminiOcrProvider();
      const BATCH_SIZE = 8;
      const CONCURRENCY = 2;
      const batches: number[][] = [];
      for (let i = 0; i < scannedPageNumbers.length; i += BATCH_SIZE) {
        batches.push(scannedPageNumbers.slice(i, i + BATCH_SIZE));
      }

      let sourcePdfForSlicing: PDFDocument | null = null;
      try {
        sourcePdfForSlicing = await PDFDocument.load(bytes, {
          ignoreEncryption: true,
        });
      } catch {
        sourcePdfForSlicing = null;
      }

      let completedBatches = 0;
      let nextBatchIdx = 0;
      const ocrModelUsed = process.env.AI_MODEL_FAST || "gemini-3.6-flash";

      const runOcrWorker = async () => {
        while (nextBatchIdx < batches.length) {
          const myIdx = nextBatchIdx;
          nextBatchIdx += 1;
          const batchPageNums = batches[myIdx]!;

          try {
            let ocrPages: Array<{
              pageNumber: number;
              extractedText: string;
              tables?: Array<{ title?: string; markdown: string }>;
              unreadable?: boolean;
              warning?: string | null;
            }> = [];

            if (sourcePdfForSlicing) {
              const sliceDoc = await PDFDocument.create();
              const copied = await sliceDoc.copyPages(
                sourcePdfForSlicing,
                batchPageNums.map((n) => n - 1)
              );
              for (const cp of copied) {
                sliceDoc.addPage(cp);
              }
              const sliceBytes = await sliceDoc.save();
              const batchRes = await ocrProvider.extractBatchFromPdfSlice({
                pdfSliceBytes: sliceBytes,
                pageNumbers: batchPageNums,
              });
              ocrPages = batchRes.pages;
            } else {
              const imgItems = batchPageNums
                .map((pageNumber) => {
                  const img = previewBytesMap.get(pageNumber);
                  return img
                    ? { pageNumber, imageBytes: img, mimeType: "image/png" as const }
                    : null;
                })
                .filter((x): x is NonNullable<typeof x> => Boolean(x));

              if (imgItems.length > 0) {
                const batchRes = await ocrProvider.extractBatchFromPageImages({
                  items: imgItems,
                });
                ocrPages = batchRes.pages;
              }
            }

            const resultMap = new Map(ocrPages.map((p) => [p.pageNumber, p]));
            for (let j = 0; j < batchPageNums.length; j += 1) {
              const pageNum = batchPageNums[j]!;
              const hit = resultMap.get(pageNum) ?? ocrPages[j];
              const target = extractedPages[pageNum - 1];
              if (!target) continue;

              if (hit && !hit.unreadable && hit.extractedText.trim()) {
                const priorLen = target.rawText.trim().length;
                target.rawText = hit.extractedText.trim();
                target.charCount = target.rawText.length;
                target.extractionMethod = priorLen > 10 ? "hybrid" : "ocr";
                if (hit.tables && hit.tables.length > 0) {
                  target.tables.push(
                    ...hit.tables.map((t) => ({ rows: [[t.markdown]] }))
                  );
                }
                ocrPagesCount += 1;

                // Stream completed page text into DB immediately so Document Viewer updates live
                await db
                  .update(documentPages)
                  .set({
                    extractionMethod: target.extractionMethod,
                    rawText: target.rawText,
                    normalizedText: target.rawText,
                    charCount: target.charCount,
                    confidenceScore: 0.85,
                    tablesJson: target.tables,
                  })
                  .where(
                    and(
                      eq(documentPages.documentId, documentId),
                      eq(documentPages.pageNumber, pageNum)
                    )
                  );
              } else {
                target.warnings.push(
                  hit?.warning ||
                    "Page contained little or no legible text during OCR."
                );
              }
            }
          } catch (batchErr) {
            const errMsg =
              batchErr instanceof Error ? batchErr.message : "OCR batch error";
            console.warn(
              `[LOCAL_OCR_BATCH_WARN] pages ${batchPageNums.join(",")}:`,
              errMsg
            );
            for (const pageNum of batchPageNums) {
              const target = extractedPages[pageNum - 1];
              if (target) {
                target.warnings.push(`OCR batch warning: ${errMsg.slice(0, 180)}`);
              }
            }
          }

          completedBatches += 1;
          const pct = Math.min(
            82,
            35 + Math.round((completedBatches / batches.length) * 45)
          );
          await recordLocalDocStage({
            documentId,
            workspaceId,
            userId,
            stage: "pdf-ocr",
            runId,
            status: completedBatches === batches.length ? "succeeded" : "running",
            progressPct: pct,
          });
        }
      };

      const workerCount = Math.min(CONCURRENCY, batches.length);
      await Promise.all(Array.from({ length: workerCount }, () => runOcrWorker()));

      await db
        .update(documents)
        .set({ ocrPagesCount, updatedAt: new Date() })
        .where(eq(documents.id, documentId));

      if (ocrPagesCount > 0) {
        await db.insert(usageRecords).values({
          userId,
          workspaceId,
          category: "ocr_pages",
          provider: "google-gemini",
          modelId: ocrModelUsed,
          units: ocrPagesCount,
          metadata: { documentId },
        });
      }
    } else if (scannedPageNumbers.length > 0) {
      for (const pageNum of scannedPageNumbers) {
        const target = extractedPages[pageNum - 1];
        if (target) {
          target.warnings.push(
            "Low native text density detected. Add GEMINI_API_KEY in apps/web/.env.local to enable automatic OCR."
          );
        }
      }
    }

    // Last-resort fallback: if OCR could not run for a page whose embedded text layer
    // was corrupted, use a cleaned version (CJK/garbage glyphs stripped) and flag it.
    for (const p of extractedPages) {
      if (
        p.extractionMethod === "unreadable" &&
        p.corruptedNativeText &&
        p.corruptedNativeText.trim().length > 0
      ) {
        const cleaned = stripCorruptedGlyphs(p.corruptedNativeText);
        if (cleaned.length >= 40) {
          p.rawText = cleaned;
          p.charCount = cleaned.length;
          p.extractionMethod = "native_text";
          p.lowConfidence = true;
          p.warnings.push(
            "OCR was unavailable for this page; using the cleaned embedded text layer (reduced accuracy). Click Reprocess later for full OCR."
          );
        }
      }
    }

    // Stage 3: Normalize, Store Final Pages, & Chunk with Page References
    await db
      .update(documents)
      .set({ ingestionStatus: "chunking", updatedAt: new Date() })
      .where(eq(documents.id, documentId));

    await recordLocalDocStage({
      documentId,
      workspaceId,
      userId,
      stage: "document-chunking",
      runId,
      status: "running",
      progressPct: 86,
    });

    const normalized = normalizeDocumentPages(
      extractedPages.map((p) => ({
        pageNumber: p.pageNumber,
        rawText: p.rawText,
        extractionMethod: p.extractionMethod,
      }))
    );

    const fullText = normalized.map((p) => p.normalizedText).join("\n");
    const detectedLang = detectDocumentLanguage(fullText);

    await db
      .delete(documentPages)
      .where(eq(documentPages.documentId, documentId));

    if (extractedPages.length > 0) {
      await db.insert(documentPages).values(
        extractedPages.map((p, idx) => ({
          documentId,
          pageNumber: p.pageNumber,
          extractionMethod: p.extractionMethod,
          isScanned: p.isScanned,
          rawText: p.rawText,
          normalizedText: normalized[idx]?.normalizedText ?? p.rawText,
          charCount: p.charCount,
          confidenceScore: p.lowConfidence
            ? 0.5
            : p.extractionMethod === "native_text"
              ? 1
              : p.extractionMethod === "ocr" || p.extractionMethod === "hybrid"
              ? 0.85
              : 0.3,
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

    if (chunks.length === 0) {
      await recordLocalDocStage({
        documentId,
        workspaceId,
        userId,
        stage: "document-chunking",
        runId,
        status: "failed",
        progressPct: 100,
        errorDetail: {
          message:
            "No readable text was extracted from this PDF. Click Reprocess to run OCR again.",
        },
      });
      await db
        .update(documents)
        .set({
          ingestionStatus: "failed",
          errorCode: "NO_READABLE_TEXT",
          errorMessage:
            "No readable text could be extracted from this PDF. Click Reprocess to run OCR again.",
          updatedAt: new Date(),
        })
        .where(eq(documents.id, documentId));
      return;
    }

    await recordLocalDocStage({
      documentId,
      workspaceId,
      userId,
      stage: "document-chunking",
      runId,
      status: "succeeded",
      progressPct: 100,
    });

    // Mark READY immediately so the user can view pages, search, and launch ALL 5 studios right away!
    await db
      .update(documents)
      .set({
        detectedLanguage: detectedLang,
        ingestionStatus: "ready",
        updatedAt: new Date(),
      })
      .where(eq(documents.id, documentId));

    // Stage 4 (Non-blocking): Populate pgvector embeddings in background for semantic search
    if (process.env.GEMINI_API_KEY?.trim() && chunks.length > 0) {
      void (async () => {
        try {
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
        } catch (aiErr) {
          console.warn("[LOCAL_DOC_EMBED_OPTIONAL_WARNING]", aiErr);
        }
      })();
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Local PDF processing failed";
    console.error("[LOCAL_DOC_PROCESSING_ERROR]", error);
    await db
      .update(documents)
      .set({
        ingestionStatus: "failed",
        errorCode: "PROCESSING_FAILED",
        errorMessage: message.slice(0, 500),
        updatedAt: new Date(),
      })
      .where(eq(documents.id, documentId));
  } finally {
    activeJobs.delete(documentId);
  }
}

/**
 * In-process pdf-lib assignment PDF exporter when WORKER_SHARED_SECRET is unset.
 */
export async function renderAssignmentPdfLocally(params: {
  workspaceId: string;
  exportId: string;
  filename: string;
  title: string;
  paperSize: "double_folio" | "folio_f4" | "a4";
  estimation: PageEstimationResult;
}): Promise<{ storageKey: string; byteLength: number }> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const mmToPt = 2.83465;
  const dimsMm =
    params.paperSize === "a4" ? { w: 210, h: 297 } : { w: 215, h: 330 };
  const pageWidth = dimsMm.w * mmToPt;
  const pageHeight = dimsMm.h * mmToPt;

  for (const folioPage of params.estimation.pages) {
    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    const marginLeft = 56;
    const marginRight = 42;
    let cursorY = pageHeight - 52;

    page.drawText(
      `HelpMyTask Draft · Estimated Handwritten Page ${folioPage.pageNumber} of ${params.estimation.pages.length}`,
      {
        x: marginLeft,
        y: pageHeight - 28,
        size: 8.5,
        font: fontRegular,
        color: rgb(0.45, 0.43, 0.4),
      }
    );

    const lineStep = Math.min(
      20,
      Math.max(
        13,
        (pageHeight - 105) / Math.max(1, params.estimation.linesPerPage)
      )
    );

    for (const line of folioPage.lines) {
      page.drawLine({
        start: { x: marginLeft - 8, y: cursorY - 3 },
        end: { x: pageWidth - marginRight, y: cursorY - 3 },
        thickness: 0.4,
        color: rgb(0.86, 0.88, 0.91),
      });

      if (line.text) {
        const isBold = line.kind === "title" || line.kind === "heading";
        const fontSize =
          line.kind === "title" ? 13 : line.kind === "heading" ? 11.5 : 10.2;
        const safeText = line.text.replace(/[^\x20-\xFF]/g, " ");
        page.drawText(safeText, {
          x: marginLeft,
          y: cursorY,
          size: fontSize,
          font: isBold ? fontBold : fontRegular,
          color: rgb(0.11, 0.11, 0.1),
        });
      }

      cursorY -= lineStep;
      if (cursorY < 42) break;
    }

    page.drawText(
      `Estimate: ${params.estimation.estimatedPages} pages (${params.estimation.wordCount} words, ~${params.estimation.estimatedWordsPerPage} w/p) — not a guarantee.`,
      {
        x: marginLeft,
        y: 22,
        size: 7.5,
        font: fontRegular,
        color: rgb(0.5, 0.48, 0.45),
      }
    );
  }

  const pdfBytes = await pdfDoc.save();
  const storageKey = buildWorkspaceObjectKey({
    workspaceId: params.workspaceId,
    category: "export",
    entityId: params.exportId,
    filename: params.filename,
  });

  await putStoredObjectBuffer({
    key: storageKey,
    body: pdfBytes,
    contentType: "application/pdf",
  });

  return { storageKey, byteLength: pdfBytes.byteLength };
}

export interface BackgroundEventPayload {
  name: string;
  data: Record<string, unknown>;
}

/**
 * Dispatches background events to Inngest when configured, or handles them
 * safely in zero-config local mode without leaving jobs stuck forever.
 */
export async function dispatchBackgroundEvent(
  event: BackgroundEventPayload
): Promise<void> {
  if (isInngestEnabled()) {
    await inngest.send(event as Parameters<typeof inngest.send>[0]);
    return;
  }

  if (event.name === "document/process.requested") {
    void processDocumentLocally(
      event.data as Parameters<typeof processDocumentLocally>[0]
    );
    return;
  }

  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasDeepgram = Boolean(process.env.DEEPGRAM_API_KEY?.trim());

  if (hasGemini || (event.name === "recall/transcription.requested" && hasDeepgram)) {
    switch (event.name) {
      case "study/flashcards.requested":
        void runFlashcardsLocally(
          event.data as Parameters<typeof runFlashcardsLocally>[0]
        );
        return;
      case "study/quiz.requested":
        void runQuizLocally(event.data as Parameters<typeof runQuizLocally>[0]);
        return;
      case "assignment/generate.requested":
        void runAssignmentLocally(
          event.data as Parameters<typeof runAssignmentLocally>[0]
        );
        return;
      case "podcast/script.requested":
        void runPodcastScriptLocally(
          event.data as Parameters<typeof runPodcastScriptLocally>[0]
        );
        return;
      case "podcast/audio.requested":
        void runPodcastAudioLocally(
          event.data as Parameters<typeof runPodcastAudioLocally>[0]
        );
        return;
      case "visual/storyboard.requested":
        void runVisualStoryboardLocally(
          event.data as Parameters<typeof runVisualStoryboardLocally>[0]
        );
        return;
      case "visual/render.requested":
        void runVisualRenderLocally(
          event.data as Parameters<typeof runVisualRenderLocally>[0]
        );
        return;
      case "recall/transcription.requested":
        void runRecallTranscriptionLocally(
          event.data as Parameters<typeof runRecallTranscriptionLocally>[0]
        );
        return;
      case "recall/evaluation.requested":
        void runRecallEvaluationLocally(
          event.data as Parameters<typeof runRecallEvaluationLocally>[0]
        );
        return;
    }
  }

  // When GEMINI_API_KEY is missing in local mode, provide an explicit,
  // honest failure reason instead of hanging indefinitely in "queued"/"generating".
  const missingKeyMsg =
    "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY in apps/web/.env.local to run AI generation.";

  const db = getDb();
  const mediaJobId =
    typeof event.data.mediaJobId === "string" ? event.data.mediaJobId : null;
  const generatedContentId =
    typeof event.data.generatedContentId === "string"
      ? event.data.generatedContentId
      : null;

  if (mediaJobId) {
    await db
      .update(mediaJobs)
      .set({
        status: "failed",
        currentStep: "configuration_required",
        errorDetail: { message: missingKeyMsg },
        completedAt: new Date(),
      })
      .where(eq(mediaJobs.id, mediaJobId));
  }

  if (generatedContentId) {
    await db
      .update(generatedContents)
      .set({
        status: "failed",
        updatedAt: new Date(),
      })
      .where(eq(generatedContents.id, generatedContentId));
  }
}
