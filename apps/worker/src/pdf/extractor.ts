import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

const globalCanvas = globalThis as Record<string, unknown>;
globalCanvas.DOMMatrix ??= DOMMatrix;
globalCanvas.Path2D ??= Path2D;
globalCanvas.ImageData ??= ImageData;

const require = createRequire(import.meta.url);
const pdfjsRoot = path.dirname(require.resolve("pdfjs-dist/package.json"));

pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
  path.join(pdfjsRoot, "legacy/build/pdf.worker.min.mjs")
).href;

export interface PdfBasicInspection {
  isValidPdf: boolean;
  sha256Hash: string;
  byteLength: number;
}

export function inspectPdfMagicAndHash(bytes: Uint8Array): PdfBasicInspection {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  const isValidPdf = head.includes("%PDF-");
  const sha256Hash = createHash("sha256").update(bytes).digest("hex");
  return {
    isValidPdf,
    sha256Hash,
    byteLength: bytes.byteLength,
  };
}

export interface ExtractedPdfPage {
  pageNumber: number;
  rawText: string;
  charCount: number;
  isScanned: boolean;
  extractionMethod: "native_text" | "ocr" | "hybrid" | "unreadable";
  previewPng: Uint8Array | null;
  tables: Array<{ rows: string[][] }>;
  warnings: string[];
}

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
}

function reconstructLinesAndTables(items: unknown[]): {
  text: string;
  tables: Array<{ rows: string[][] }>;
} {
  const positioned: PositionedTextItem[] = [];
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

  if (positioned.length === 0) {
    return { text: "", tables: [] };
  }

  // Group into horizontal lines by Y coordinate (tolerance 3pt)
  positioned.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PositionedTextItem[][] = [];

  for (const token of positioned) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && lastLine[0] && Math.abs(lastLine[0].y - token.y) <= 3.5) {
      lastLine.push(token);
    } else {
      lines.push([token]);
    }
  }

  const lineStrings: string[] = [];
  const candidateTableRows: string[][] = [];

  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    const cells: string[] = [];
    let currentCell = "";
    let prevX: number | null = null;

    for (const tok of line) {
      if (prevX !== null && tok.x - prevX > 42 && currentCell.trim()) {
        cells.push(currentCell.trim());
        currentCell = tok.str;
      } else {
        currentCell = currentCell ? `${currentCell} ${tok.str}` : tok.str;
      }
      prevX = tok.x + tok.str.length * 4;
    }
    if (currentCell.trim()) {
      cells.push(currentCell.trim());
    }

    if (cells.length >= 3) {
      candidateTableRows.push(cells);
    }
    lineStrings.push(cells.join("  "));
  }

  const tables =
    candidateTableRows.length >= 2 ? [{ rows: candidateTableRows }] : [];

  return {
    text: lineStrings.join("\n").trim(),
    tables,
  };
}

function computeGarbledRatio(text: string): number {
  if (!text.length) return 0;
  let bad = 0;
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code === 0xfffd || (code < 32 && code !== 10 && code !== 13 && code !== 9)) {
      bad += 1;
    }
  }
  return bad / text.length;
}

class NapiCanvasFactory {
  create(width: number, height: number) {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const canvas = createCanvas(safeW, safeH);
    const context = canvas.getContext("2d");
    return { canvas, context };
  }
  reset(
    canvasAndContext: { canvas: ReturnType<typeof createCanvas> },
    width: number,
    height: number
  ) {
    canvasAndContext.canvas.width = Math.max(1, Math.floor(width));
    canvasAndContext.canvas.height = Math.max(1, Math.floor(height));
  }
  destroy(canvasAndContext: { canvas: ReturnType<typeof createCanvas> | null }) {
    if (canvasAndContext.canvas) {
      canvasAndContext.canvas.width = 0;
      canvasAndContext.canvas.height = 0;
      canvasAndContext.canvas = null;
    }
  }
}

export async function extractPdfPages(
  bytes: Uint8Array,
  options: {
    renderPreviews?: boolean;
    previewScale?: number;
    maxPages?: number;
  } = {}
): Promise<{
  pageCount: number;
  pages: ExtractedPdfPage[];
}> {
  const renderPreviews = options.renderPreviews ?? true;
  const previewScale = options.previewScale ?? 1.5;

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
  const limit = options.maxPages
    ? Math.min(totalPages, options.maxPages)
    : totalPages;

  const canvasFactory = new NapiCanvasFactory();
  const pages: ExtractedPdfPage[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= limit; pageNumber += 1) {
      const page = await pdfDoc.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const { text, tables } = reconstructLinesAndTables(textContent.items);
      const charCount = text.length;
      const garbledRatio = computeGarbledRatio(text);
      const warnings: string[] = [];

      const isScanned = charCount < 40 || garbledRatio > 0.25;
      if (garbledRatio > 0.25) {
        warnings.push(
          "High unmapped/garbled glyph ratio detected; routed to OCR."
        );
      } else if (charCount < 40) {
        warnings.push("Low native text density detected; routed to OCR.");
      }

      let previewPng: Uint8Array | null = null;
      if (renderPreviews || isScanned) {
        const viewport = page.getViewport({ scale: isScanned ? 2.0 : previewScale });
        const { canvas, context } = canvasFactory.create(
          viewport.width,
          viewport.height
        );
        await page.render({
          canvas: null,
          canvasContext: context as unknown as CanvasRenderingContext2D,
          viewport,
        }).promise;
        previewPng = new Uint8Array(canvas.toBuffer("image/png"));
        canvas.width = 0;
        canvas.height = 0;
      }

      page.cleanup();

      pages.push({
        pageNumber,
        rawText: text,
        charCount,
        isScanned,
        extractionMethod: isScanned ? "unreadable" : "native_text",
        previewPng,
        tables,
        warnings,
      });
    }
  } finally {
    await loadingTask.destroy();
  }

  return { pageCount: totalPages, pages };
}
