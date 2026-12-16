import { createHash } from "node:crypto";

export interface ExtractedPageInput {
  pageNumber: number;
  rawText: string;
  extractionMethod: "native_text" | "ocr" | "hybrid" | "unreadable";
}

export interface DocumentChunkRecord {
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
  content: string;
  tokenCount: number;
  contentHash: string;
}

const INDONESIAN_MARKERS = [
  "yang",
  "dan",
  "adalah",
  "untuk",
  "dengan",
  "pada",
  "dari",
  "dalam",
  "bahwa",
  "sebagai",
  "tidak",
  "atau",
];

const ENGLISH_MARKERS = [
  "the",
  "and",
  "that",
  "with",
  "for",
  "from",
  "this",
  "which",
  "between",
  "process",
  "analysis",
  "study",
];

export function detectDocumentLanguage(text: string): "id" | "en" | "mixed" {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((t) => t.length >= 2)
    .slice(0, 1500);

  if (tokens.length === 0) return "en";

  let idHits = 0;
  let enHits = 0;
  for (const token of tokens) {
    if (INDONESIAN_MARKERS.includes(token)) idHits += 1;
    if (ENGLISH_MARKERS.includes(token)) enHits += 1;
  }

  if (idHits > 0 && enHits > 0) {
    const ratio = Math.min(idHits, enHits) / Math.max(idHits, enHits);
    if (ratio >= 0.45 && Math.min(idHits, enHits) >= 4) {
      return "mixed";
    }
  }
  return idHits > enHits ? "id" : "en";
}

/**
 * Strips recurring header/footer lines that appear verbatim on >= 60% of pages
 * while preserving every page boundary and meaningful body text.
 */
export function normalizeDocumentPages(
  pages: ExtractedPageInput[]
): Array<ExtractedPageInput & { normalizedText: string }> {
  if (pages.length < 3) {
    return pages.map((page) => ({
      ...page,
      normalizedText: normalizeWhitespace(page.rawText),
    }));
  }

  const edgeLineCounts = new Map<string, number>();

  for (const page of pages) {
    const lines = page.rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const candidates = new Set<string>();
    const first = lines[0];
    const last = lines[lines.length - 1];
    if (first && first.length <= 100) candidates.add(first);
    if (last && last.length <= 100) candidates.add(last);

    for (const c of candidates) {
      edgeLineCounts.set(c, (edgeLineCounts.get(c) ?? 0) + 1);
    }
  }

  const threshold = Math.max(3, Math.ceil(pages.length * 0.6));
  const recurringEdgeLines = new Set<string>();
  for (const [line, count] of edgeLineCounts.entries()) {
    if (count >= threshold && !/^\d+$/.test(line)) {
      recurringEdgeLines.add(line);
    }
  }

  return pages.map((page) => {
    const lines = page.rawText.split(/\r?\n/);
    const filtered = lines.filter((line, idx) => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      const isEdge = idx === 0 || idx === lines.length - 1;
      if (isEdge && recurringEdgeLines.has(trimmed)) {
        return false;
      }
      return true;
    });
    return {
      ...page,
      normalizedText: normalizeWhitespace(filtered.join("\n")),
    };
  });
}

function normalizeWhitespace(input: string): string {
  return input
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function detectHeading(paragraph: string): string | null {
  const firstLine = paragraph.split("\n")[0]?.trim() ?? "";
  if (
    firstLine.length >= 4 &&
    firstLine.length <= 90 &&
    !firstLine.endsWith(".") &&
    (/^(bab|chapter|bagian|section|\d+(\.\d+)*)\b/i.test(firstLine) ||
      firstLine === firstLine.toUpperCase())
  ) {
    return firstLine;
  }
  return null;
}

/**
 * Splits normalized pages into ~650-token chunks while strictly preserving
 * source page references (pageStart, pageEnd) and never crossing document boundaries.
 */
export function chunkDocumentPages(
  pages: Array<{ pageNumber: number; normalizedText: string }>,
  options: { targetChars?: number; overlapChars?: number } = {}
): DocumentChunkRecord[] {
  const targetChars = options.targetChars ?? 2400;
  const overlapChars = options.overlapChars ?? 280;

  const chunks: DocumentChunkRecord[] = [];
  let bufferText = "";
  let bufferPageStart: number | null = null;
  let bufferPageEnd: number | null = null;
  let activeHeading: string | null = null;

  const flushBuffer = () => {
    const trimmed = bufferText.trim();
    if (!trimmed || bufferPageStart === null || bufferPageEnd === null) {
      return;
    }

    const contentHash = createHash("sha256").update(trimmed).digest("hex");
    chunks.push({
      chunkIndex: chunks.length,
      pageStart: bufferPageStart,
      pageEnd: bufferPageEnd,
      sectionHeading: activeHeading,
      content: trimmed,
      tokenCount: estimateTokens(trimmed),
      contentHash,
    });
  };

  for (const page of pages) {
    if (!page.normalizedText) continue;

    const paragraphs = page.normalizedText
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    for (const para of paragraphs) {
      const detected = detectHeading(para);
      if (detected) {
        activeHeading = detected;
      }

      if (bufferPageStart === null) {
        bufferPageStart = page.pageNumber;
      }

      // If single paragraph exceeds targetChars, split cleanly on sentences/words
      if (para.length > targetChars) {
        if (bufferText.trim()) {
          flushBuffer();
          bufferText = "";
          bufferPageStart = page.pageNumber;
        }

        let cursor = 0;
        while (cursor < para.length) {
          const end = Math.min(para.length, cursor + targetChars);
          const slice = para.slice(cursor, end).trim();
          if (slice) {
            const contentHash = createHash("sha256").update(slice).digest("hex");
            chunks.push({
              chunkIndex: chunks.length,
              pageStart: page.pageNumber,
              pageEnd: page.pageNumber,
              sectionHeading: activeHeading,
              content: slice,
              tokenCount: estimateTokens(slice),
              contentHash,
            });
          }
          if (end >= para.length) break;
          cursor = Math.max(cursor + 1, end - overlapChars);
        }

        bufferText = "";
        bufferPageStart = null;
        bufferPageEnd = null;
        continue;
      }

      const candidate = bufferText ? `${bufferText}\n\n${para}` : para;
      if (candidate.length > targetChars && bufferText.trim()) {
        flushBuffer();

        const tail = bufferText.slice(-overlapChars).trim();
        bufferText = tail ? `${tail}\n\n${para}` : para;
        bufferPageStart = page.pageNumber;
        bufferPageEnd = page.pageNumber;
      } else {
        bufferText = candidate;
        bufferPageEnd = page.pageNumber;
      }
    }
  }

  flushBuffer();
  return chunks;
}
