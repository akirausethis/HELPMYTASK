export type PaperSize = "double_folio" | "folio_f4" | "a4";
export type FolioLayout = "double_folio_folded" | "single_sheet";
export type HandwritingSize = "small" | "medium" | "large";
export type LineSpacing = "tight" | "normal" | "wide";
export type WritingDensity = "compact" | "balanced" | "spacious";

export interface PageEstimationConfig {
  paperSize: PaperSize;
  folioLayout: FolioLayout;
  isDoubleSided: boolean;
  marginsCm: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
  handwritingSize: HandwritingSize;
  lineSpacing: LineSpacing;
  writingDensity: WritingDensity;
  customWordsPerLine?: number;
  customLinesPerPage?: number;
}

export interface AssignmentSectionInput {
  id: string;
  heading: string;
  paragraphs: Array<{
    id: string;
    text: string;
  }>;
}

export interface AssignmentReferenceInput {
  id: string;
  citationText: string;
}

export interface SimulatedFolioLine {
  lineNumber: number;
  text: string;
  kind: "title" | "heading" | "body" | "reference" | "blank";
}

export interface SimulatedFolioPage {
  pageNumber: number;
  lines: SimulatedFolioLine[];
}

export interface PageEstimationResult {
  wordCount: number;
  wordsPerLine: number;
  linesPerPage: number;
  estimatedWordsPerPage: number;
  estimatedPages: number;
  physicalSheetsNeeded: number;
  minPages: number;
  maxPages: number;
  remainingWordsNeeded: number;
  excessWordsOverMax: number;
  targetStatus: "under_target" | "within_target" | "over_target";
  pages: SimulatedFolioPage[];
  isEstimateDisclaimer: string;
}

const PAPER_DIMENSIONS_MM: Record<PaperSize, { widthMm: number; heightMm: number }> = {
  double_folio: { widthMm: 215, heightMm: 330 }, // per written folio page
  folio_f4: { widthMm: 215, heightMm: 330 },
  a4: { widthMm: 210, heightMm: 297 },
};

const HANDWRITING_CHARS_PER_MM: Record<HandwritingSize, number> = {
  small: 0.36,
  medium: 0.29,
  large: 0.22,
};

const DENSITY_MULTIPLIER: Record<WritingDensity, number> = {
  compact: 1.12,
  balanced: 1.0,
  spacious: 0.84,
};

const LINE_SPACING_MULTIPLIER: Record<LineSpacing, number> = {
  tight: 1.0,
  normal: 0.9,
  wide: 0.5, // skipping every other ruled line
};

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function computeHandwritingCapacity(config: PageEstimationConfig): {
  linesPerPage: number;
  wordsPerLine: number;
  charsPerLine: number;
  estimatedWordsPerPage: number;
} {
  const dims = PAPER_DIMENSIONS_MM[config.paperSize];
  const printableHeightMm = Math.max(
    80,
    dims.heightMm - (config.marginsCm.top + config.marginsCm.bottom) * 10
  );
  const printableWidthMm = Math.max(
    60,
    dims.widthMm - (config.marginsCm.left + config.marginsCm.right) * 10
  );

  // Standard ruled folio pitch ~8.0mm
  const rawLines = Math.floor(printableHeightMm / 8.0);
  const linesPerPage =
    config.customLinesPerPage ??
    Math.max(12, Math.floor(rawLines * LINE_SPACING_MULTIPLIER[config.lineSpacing]));

  const charsPerLine = Math.max(
    24,
    Math.round(
      printableWidthMm *
        HANDWRITING_CHARS_PER_MM[config.handwritingSize] *
        DENSITY_MULTIPLIER[config.writingDensity]
    )
  );

  // Average Indonesian/English academic word + space ~ 6.4 chars
  const wordsPerLine =
    config.customWordsPerLine ??
    Math.max(4, Number((charsPerLine / 6.4).toFixed(1)));

  const estimatedWordsPerPage = Math.max(
    40,
    Math.round(linesPerPage * wordsPerLine * 0.9) // accounts for headings & paragraph breaks
  );

  return {
    linesPerPage,
    wordsPerLine,
    charsPerLine,
    estimatedWordsPerPage,
  };
}

function wrapTextToLines(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const wrapped: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      wrapped.push(current);
      current = word;
    }
  }
  if (current) wrapped.push(current);
  return wrapped;
}

/**
 * Deterministic handwritten page estimation and simulated folio line layout.
 * Note: Page counts are estimates calibrated to configurable assumptions, not guarantees.
 */
export function estimateAssignmentPages(params: {
  title: string;
  sections: AssignmentSectionInput[];
  references: AssignmentReferenceInput[];
  config: PageEstimationConfig;
  minPages: number;
  maxPages: number;
}): PageEstimationResult {
  const capacity = computeHandwritingCapacity(params.config);
  const allLines: Array<{ text: string; kind: SimulatedFolioLine["kind"] }> = [];

  // Title header block
  for (const tLine of wrapTextToLines(params.title, capacity.charsPerLine)) {
    allLines.push({ text: tLine, kind: "title" });
  }
  allLines.push({ text: "", kind: "blank" });

  let totalWords = countWords(params.title);

  for (const section of params.sections) {
    for (const hLine of wrapTextToLines(section.heading, capacity.charsPerLine)) {
      allLines.push({ text: hLine, kind: "heading" });
    }
    totalWords += countWords(section.heading);

    for (const para of section.paragraphs) {
      totalWords += countWords(para.text);
      const wrapped = wrapTextToLines(para.text, capacity.charsPerLine);
      for (const line of wrapped) {
        allLines.push({ text: line, kind: "body" });
      }
      allLines.push({ text: "", kind: "blank" });
    }
  }

  if (params.references.length > 0) {
    allLines.push({ text: "Daftar Pustaka / References", kind: "heading" });
    for (const ref of params.references) {
      totalWords += countWords(ref.citationText);
      const wrapped = wrapTextToLines(ref.citationText, capacity.charsPerLine);
      for (const line of wrapped) {
        allLines.push({ text: line, kind: "reference" });
      }
    }
  }

  // Paginate lines across folio pages
  const pages: SimulatedFolioPage[] = [];
  for (let i = 0; i < allLines.length; i += capacity.linesPerPage) {
    const slice = allLines.slice(i, i + capacity.linesPerPage);
    pages.push({
      pageNumber: pages.length + 1,
      lines: slice.map((item, idx) => ({
        lineNumber: idx + 1,
        text: item.text,
        kind: item.kind,
      })),
    });
  }

  if (pages.length === 0) {
    pages.push({ pageNumber: 1, lines: [] });
  }

  const lastPage = pages[pages.length - 1]!;
  const lastPageFraction =
    pages.length === 1 && allLines.length === 0
      ? 0
      : Number((lastPage.lines.length / capacity.linesPerPage).toFixed(2));
  const estimatedPages = Number(
    (Math.max(0, pages.length - 1) + lastPageFraction).toFixed(1)
  );

  const pagesPerSheet =
    params.config.folioLayout === "double_folio_folded"
      ? params.config.isDoubleSided
        ? 4
        : 2
      : params.config.isDoubleSided
      ? 2
      : 1;

  const physicalSheetsNeeded = Math.max(
    1,
    Math.ceil(Math.ceil(estimatedPages) / pagesPerSheet)
  );

  const minTargetWords = Math.round(
    params.minPages * capacity.estimatedWordsPerPage
  );
  const maxTargetWords = Math.round(
    params.maxPages * capacity.estimatedWordsPerPage
  );

  const remainingWordsNeeded = Math.max(0, minTargetWords - totalWords);
  const excessWordsOverMax = Math.max(0, totalWords - maxTargetWords);

  const targetStatus =
    estimatedPages < params.minPages
      ? "under_target"
      : estimatedPages > params.maxPages
      ? "over_target"
      : "within_target";

  return {
    wordCount: totalWords,
    wordsPerLine: capacity.wordsPerLine,
    linesPerPage: capacity.linesPerPage,
    estimatedWordsPerPage: capacity.estimatedWordsPerPage,
    estimatedPages,
    physicalSheetsNeeded,
    minPages: params.minPages,
    maxPages: params.maxPages,
    remainingWordsNeeded,
    excessWordsOverMax,
    targetStatus,
    pages,
    isEstimateDisclaimer:
      "Handwritten page count is an estimate calibrated to your paper, margin, and handwriting assumptions—not a guarantee.",
  };
}
