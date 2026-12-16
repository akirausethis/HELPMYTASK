import http from "node:http";
import { getServiceReadiness } from "@helpmytask/core";
import {
  buildWorkspaceObjectKey,
  getStoredObjectBuffer,
  putStoredObjectBuffer,
} from "@helpmytask/storage";
import { z } from "zod";
import { extractPdfPages, inspectPdfMagicAndHash } from "./pdf/extractor";
import { runPageOcr } from "./pdf/ocr";
import { renderAssignmentExportPdf } from "./pdf/assignment-export";
import { stitchAudioSegments } from "./media/audio-stitcher";
import {
  composeVisualLearningVideo,
  renderEditorialSlidePng,
} from "./media/visual-renderer";

export function verifyWorkerAuth(authHeader: string | undefined): boolean {
  const expected = process.env.WORKER_SHARED_SECRET;
  if (!expected) {
    return false;
  }
  return authHeader === `Bearer ${expected}`;
}

const workerExtractRequestSchema = z.object({
  workspaceId: z.string().uuid(),
  documentId: z.string().uuid(),
  storageKey: z.string().min(1),
  renderPreviews: z.boolean().optional().default(true),
});

const workerOcrRequestSchema = z.object({
  previewImageKey: z.string().min(1),
  pageNumber: z.number().int().min(1),
});

const workerExportPdfSchema = z.object({
  workspaceId: z.string().uuid(),
  exportId: z.string().uuid(),
  filename: z.string().min(1),
  title: z.string().min(1),
  paperSize: z.enum(["double_folio", "folio_f4", "a4"]),
  estimation: z.any(),
});

const workerStitchAudioSchema = z.object({
  workspaceId: z.string().uuid(),
  podcastId: z.string().uuid(),
  assetId: z.string().uuid(),
  segmentKeys: z.array(z.string().min(1)).min(1),
  speakingSpeed: z.number().min(0.8).max(1.3).optional(),
});

const workerRenderSlideSchema = z.object({
  workspaceId: z.string().uuid(),
  storyboardId: z.string().uuid(),
  sceneId: z.string().uuid(),
  sceneIndex: z.number().int().min(0),
  totalScenes: z.number().int().min(1),
  title: z.string(),
  onScreenText: z.string(),
  narrationSummary: z.string(),
  citationLabel: z.string(),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]),
});

const workerComposeVideoSchema = z.object({
  workspaceId: z.string().uuid(),
  storyboardId: z.string().uuid(),
  renderId: z.string().uuid(),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]),
  scenes: z.array(
    z.object({
      sceneIndex: z.number().int().min(0),
      durationSec: z.number().min(1),
      videoKey: z.string().nullable().optional(),
      slideImageKey: z.string().nullable().optional(),
      audioKey: z.string().nullable().optional(),
    })
  ),
});

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown
): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

export function createWorkerServer() {
  return http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      sendJson(res, 200, {
        status: "ok",
        service: "helpmytask-worker",
        readiness: getServiceReadiness(),
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (!verifyWorkerAuth(req.headers.authorization)) {
      sendJson(res, 401, { error: "Unauthorized worker call" });
      return;
    }

    try {
      if (req.method === "POST" && req.url === "/jobs/pdf-extract") {
        const parsed = workerExtractRequestSchema.parse(await readJsonBody(req));
        const bytes = await getStoredObjectBuffer(parsed.storageKey);
        const inspection = inspectPdfMagicAndHash(bytes);

        if (!inspection.isValidPdf) {
          sendJson(res, 422, {
            error: "INVALID_PDF_MAGIC_BYTES",
            message: "Uploaded file does not have a valid %PDF- header.",
          });
          return;
        }

        const extracted = await extractPdfPages(bytes, {
          renderPreviews: parsed.renderPreviews,
        });

        const storedPages = [];
        for (const page of extracted.pages) {
          let previewImageKey: string | null = null;
          if (page.previewPng) {
            previewImageKey = buildWorkspaceObjectKey({
              workspaceId: parsed.workspaceId,
              category: "document-page",
              entityId: parsed.documentId,
              filename: `page-${page.pageNumber}.png`,
            });
            await putStoredObjectBuffer({
              key: previewImageKey,
              body: page.previewPng,
              contentType: "image/png",
            });
          }

          storedPages.push({
            pageNumber: page.pageNumber,
            rawText: page.rawText,
            charCount: page.charCount,
            isScanned: page.isScanned,
            extractionMethod: page.extractionMethod,
            previewImageKey,
            tables: page.tables,
            warnings: page.warnings,
          });
        }

        sendJson(res, 200, {
          sha256Hash: inspection.sha256Hash,
          byteLength: inspection.byteLength,
          pageCount: extracted.pageCount,
          pages: storedPages,
        });
        return;
      }

      if (req.method === "POST" && req.url === "/jobs/pdf-ocr") {
        const parsed = workerOcrRequestSchema.parse(await readJsonBody(req));
        const imageBytes = await getStoredObjectBuffer(parsed.previewImageKey);
        const ocr = await runPageOcr({
          imageBytes,
          pageNumber: parsed.pageNumber,
        });
        sendJson(res, 200, ocr);
        return;
      }

      if (req.method === "POST" && req.url === "/jobs/export-assignment-pdf") {
        const parsed = workerExportPdfSchema.parse(await readJsonBody(req));
        const pdfBytes = await renderAssignmentExportPdf({
          title: parsed.title,
          paperSize: parsed.paperSize,
          estimation: parsed.estimation,
        });

        const exportKey = buildWorkspaceObjectKey({
          workspaceId: parsed.workspaceId,
          category: "export",
          entityId: parsed.exportId,
          filename: parsed.filename,
        });

        await putStoredObjectBuffer({
          key: exportKey,
          body: pdfBytes,
          contentType: "application/pdf",
        });

        sendJson(res, 200, {
          storageKey: exportKey,
          byteLength: pdfBytes.byteLength,
        });
        return;
      }

      if (req.method === "POST" && req.url === "/jobs/stitch-podcast-audio") {
        const parsed = workerStitchAudioSchema.parse(await readJsonBody(req));
        const wavBuffers: Uint8Array[] = [];
        for (const segKey of parsed.segmentKeys) {
          wavBuffers.push(await getStoredObjectBuffer(segKey));
        }

        const stitched = await stitchAudioSegments({
          wavBuffers,
          speakingSpeed: parsed.speakingSpeed,
        });

        const outputKey = buildWorkspaceObjectKey({
          workspaceId: parsed.workspaceId,
          category: "podcast-audio",
          entityId: parsed.podcastId,
          filename: `podcast-${parsed.assetId}.${stitched.extension}`,
        });

        await putStoredObjectBuffer({
          key: outputKey,
          body: stitched.outputBuffer,
          contentType: stitched.mimeType,
        });

        sendJson(res, 200, {
          storageKey: outputKey,
          mimeType: stitched.mimeType,
          byteLength: stitched.outputBuffer.byteLength,
          encoder: stitched.encoder,
        });
        return;
      }

      if (req.method === "POST" && req.url === "/jobs/render-slide") {
        const parsed = workerRenderSlideSchema.parse(await readJsonBody(req));
        const png = renderEditorialSlidePng({
          sceneIndex: parsed.sceneIndex,
          totalScenes: parsed.totalScenes,
          title: parsed.title,
          onScreenText: parsed.onScreenText,
          narrationSummary: parsed.narrationSummary,
          citationLabel: parsed.citationLabel,
          aspectRatio: parsed.aspectRatio,
        });

        const slideKey = buildWorkspaceObjectKey({
          workspaceId: parsed.workspaceId,
          category: "visual-scene",
          entityId: parsed.storyboardId,
          filename: `slide-${parsed.sceneId}.png`,
        });

        await putStoredObjectBuffer({
          key: slideKey,
          body: png,
          contentType: "image/png",
        });

        sendJson(res, 200, { storageKey: slideKey, byteLength: png.byteLength });
        return;
      }

      if (req.method === "POST" && req.url === "/jobs/render-visual-video") {
        const parsed = workerComposeVideoSchema.parse(await readJsonBody(req));
        const sceneInputs = await Promise.all(
          parsed.scenes.map(async (s) => ({
            sceneIndex: s.sceneIndex,
            durationSec: s.durationSec,
            videoBytes: s.videoKey
              ? await getStoredObjectBuffer(s.videoKey)
              : null,
            slidePngBytes: s.slideImageKey
              ? await getStoredObjectBuffer(s.slideImageKey)
              : null,
            audioWavBytes: s.audioKey
              ? await getStoredObjectBuffer(s.audioKey)
              : null,
          }))
        );

        const composed = await composeVisualLearningVideo({
          aspectRatio: parsed.aspectRatio,
          scenes: sceneInputs,
        });

        if (!composed.rendered) {
          sendJson(res, 200, {
            rendered: false,
            reason: composed.reason,
          });
          return;
        }

        const renderKey = buildWorkspaceObjectKey({
          workspaceId: parsed.workspaceId,
          category: "visual-render",
          entityId: parsed.storyboardId,
          filename: `render-${parsed.renderId}.mp4`,
        });

        await putStoredObjectBuffer({
          key: renderKey,
          body: composed.mp4Buffer,
          contentType: "video/mp4",
        });

        sendJson(res, 200, {
          rendered: true,
          storageKey: renderKey,
          byteLength: composed.mp4Buffer.byteLength,
          resolution: composed.resolution,
        });
        return;
      }

      sendJson(res, 404, { error: "Unknown worker job route" });
    } catch (err) {
      sendJson(res, 500, {
        error: "WORKER_EXECUTION_ERROR",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.WORKER_PORT || 4001);
  const server = createWorkerServer();
  server.listen(port, () => {
    console.log(`HelpMyTask worker listening on http://localhost:${port}`);
  });
}

function pathToFileURL(filePath: string) {
  const normalized = filePath.replace(/\\/g, "/");
  return new URL(
    normalized.startsWith("/") ? `file://${normalized}` : `file:///${normalized}`
  );
}
