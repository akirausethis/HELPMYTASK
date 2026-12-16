import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import {
  chunkDocumentPages,
  detectDocumentLanguage,
  normalizeDocumentPages,
  type SharedKnowledgeRepresentation,
} from "../packages/core/src";
import { sanitizeSharedKnowledgeCitations } from "../packages/ai/src";
import {
  extractPdfPages,
  inspectPdfMagicAndHash,
} from "../apps/worker/src/pdf/extractor";
import { computeKnowledgeContextHash } from "../apps/web/src/lib/knowledge-service";

async function createSamplePdfBytes(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  // Page 1: Native Indonesian academic text
  const p1 = pdfDoc.addPage([600, 800]);
  p1.drawText("Universitas Indonesia - Ringkasan Kuliah", {
    x: 50,
    y: 760,
    size: 10,
    font,
  });
  p1.drawText(
    "Hukum tata negara adalah sekumpulan peraturan yang mengatur organisasi negara dan hubungan antar lembaga negara di Indonesia.",
    { x: 50, y: 700, size: 12, font, maxWidth: 500 }
  );

  // Page 2: Native English academic text
  const p2 = pdfDoc.addPage([600, 800]);
  p2.drawText("Universitas Indonesia - Ringkasan Kuliah", {
    x: 50,
    y: 760,
    size: 10,
    font,
  });
  p2.drawText(
    "Constitutional law establishes the separation of powers between executive, legislative, and judicial branches in modern democratic systems.",
    { x: 50, y: 700, size: 12, font, maxWidth: 500 }
  );

  // Page 3: Scanned/image-only simulated page (no selectable text, only vector box)
  const p3 = pdfDoc.addPage([600, 800]);
  p3.drawRectangle({
    x: 60,
    y: 300,
    width: 480,
    height: 300,
    color: rgb(0.92, 0.92, 0.92),
  });

  return pdfDoc.save();
}

describe("Phase 2 Document Intelligence with real PDF fixtures", () => {
  it("extracts native text, renders PNG previews, and flags low-text pages as scanned", async () => {
    const pdfBytes = await createSamplePdfBytes();
    const inspection = inspectPdfMagicAndHash(pdfBytes);

    expect(inspection.isValidPdf).toBe(true);
    expect(inspection.sha256Hash).toHaveLength(64);

    const extracted = await extractPdfPages(pdfBytes, { renderPreviews: true });
    expect(extracted.pageCount).toBe(3);

    const page1 = extracted.pages[0]!;
    const page2 = extracted.pages[1]!;
    const page3 = extracted.pages[2]!;

    expect(page1.isScanned).toBe(false);
    expect(page1.extractionMethod).toBe("native_text");
    expect(page1.rawText).toContain("Hukum tata negara");
    expect(page1.previewPng?.slice(0, 4)).toEqual(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    );

    expect(page2.isScanned).toBe(false);
    expect(page2.rawText).toContain("Constitutional law");

    expect(page3.isScanned).toBe(true);
    expect(page3.extractionMethod).toBe("unreadable");
    expect(page3.warnings.length).toBeGreaterThan(0);
  });

  it("normalizes headers, detects Indonesian/English/mixed text, and preserves page references in chunks", () => {
    const normalized = normalizeDocumentPages([
      {
        pageNumber: 1,
        extractionMethod: "native_text",
        rawText:
          "Header Tetap\nBab 1 Pendahuluan\n\nHukum tata negara adalah peraturan dasar yang mengatur organisasi negara pada masyarakat modern.",
      },
      {
        pageNumber: 2,
        extractionMethod: "native_text",
        rawText:
          "Header Tetap\nPasal 1 ayat 2 menjelaskan kedaulatan berada di tangan rakyat dan dilaksanakan menurut undang-undang dasar.",
      },
      {
        pageNumber: 3,
        extractionMethod: "native_text",
        rawText:
          "Header Tetap\nPemisahan kekuasaan bertujuan untuk mencegah penyalahgunaan wewenang oleh lembaga negara.",
      },
    ]);

    expect(normalized[0]!.normalizedText).not.toContain("Header Tetap");
    expect(
      detectDocumentLanguage(
        normalized.map((p) => p.normalizedText).join(" ")
      )
    ).toBe("id");

    const chunks = chunkDocumentPages(normalized, {
      targetChars: 130,
      overlapChars: 20,
    });
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0]!.pageStart).toBe(1);
    expect(chunks[chunks.length - 1]!.pageEnd).toBe(3);
  });

  it("strips hallucinated document IDs and out-of-range page numbers from SharedKnowledge", () => {
    const docId = "11111111-1111-4111-8111-111111111111";
    const fakeDocId = "99999999-9999-4999-8999-999999999999";

    const rawKnowledge: SharedKnowledgeRepresentation = {
      schemaVersion: "1.0.0",
      language: "id",
      executiveSummary: "Ringkasan materi kuliah.",
      hierarchicalOutline: [
        {
          id: "o1",
          title: "Bab 1",
          level: 1,
          pageStart: 1,
          pageEnd: 2,
          documentId: docId,
        },
        {
          id: "o2",
          title: "Hallucinated Doc",
          level: 1,
          pageStart: 1,
          pageEnd: 1,
          documentId: fakeDocId,
        },
      ],
      mainTopics: [
        {
          id: "t1",
          name: "Konstitusi",
          summary: "Aturan dasar negara.",
          subtopics: [],
          sourceRefs: [
            { documentId: docId, pageNumber: 1 },
            { documentId: docId, pageNumber: 99 },
            { documentId: fakeDocId, pageNumber: 1 },
          ],
        },
      ],
      keyConcepts: [],
      terminologyAndNames: [],
      processesAndSequences: [],
      conceptRelationships: [],
      importantNumbersAndFacts: [],
      unreadableOrUncertainSections: [],
    };

    const { sanitized, strippedCitationCount } =
      sanitizeSharedKnowledgeCitations(rawKnowledge, [
        { documentId: docId, pageCount: 3 },
      ]);

    expect(strippedCitationCount).toBe(3);
    expect(sanitized.hierarchicalOutline).toHaveLength(1);
    expect(sanitized.mainTopics[0]!.sourceRefs).toEqual([
      { documentId: docId, pageNumber: 1 },
    ]);
  });

  it("computes order-independent deterministic context hashes", () => {
    const h1 = computeKnowledgeContextHash([
      { id: "b", knowledgeVersion: 1 },
      { id: "a", knowledgeVersion: 2 },
    ]);
    const h2 = computeKnowledgeContextHash([
      { id: "a", knowledgeVersion: 2 },
      { id: "b", knowledgeVersion: 1 },
    ]);
    expect(h1).toBe(h2);
  });
});
