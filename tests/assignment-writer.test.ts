import { describe, expect, it } from "vitest";
import {
  estimateAssignmentPages,
  type PageEstimationConfig,
} from "../packages/core/src";
import { sanitizeAssignmentCitations } from "../packages/ai/src";
import { renderAssignmentExportPdf } from "../apps/worker/src/pdf/assignment-export";

const BASE_CONFIG: PageEstimationConfig = {
  paperSize: "double_folio",
  folioLayout: "double_folio_folded",
  isDoubleSided: true,
  marginsCm: { top: 2.5, bottom: 2.0, left: 2.5, right: 1.5 },
  handwritingSize: "medium",
  lineSpacing: "normal",
  writingDensity: "balanced",
};

const SAMPLE_TEXT = Array.from({ length: 180 }, (_, i) => `konsep${i}`).join(
  " "
);

describe("Phase 5 Assignment Writer & Double Folio estimation", () => {
  it("estimates more pages for large/wide handwriting than small/tight handwriting", () => {
    const smallTight = estimateAssignmentPages({
      title: "Tugas Hukum Tata Negara",
      sections: [
        {
          id: "s1",
          heading: "Pendahuluan",
          paragraphs: [{ id: "p1", text: SAMPLE_TEXT }],
        },
      ],
      references: [],
      config: {
        ...BASE_CONFIG,
        handwritingSize: "small",
        lineSpacing: "tight",
        writingDensity: "compact",
      },
      minPages: 2,
      maxPages: 4,
    });

    const largeWide = estimateAssignmentPages({
      title: "Tugas Hukum Tata Negara",
      sections: [
        {
          id: "s1",
          heading: "Pendahuluan",
          paragraphs: [{ id: "p1", text: SAMPLE_TEXT }],
        },
      ],
      references: [],
      config: {
        ...BASE_CONFIG,
        handwritingSize: "large",
        lineSpacing: "wide",
        writingDensity: "spacious",
      },
      minPages: 2,
      maxPages: 4,
    });

    expect(largeWide.estimatedPages).toBeGreaterThan(
      smallTight.estimatedPages
    );
    expect(smallTight.isEstimateDisclaimer).toContain("estimate");
  });

  it("renders a valid multi-page PDF export from simulated folio pages", async () => {
    const est = estimateAssignmentPages({
      title: "Analisis Konstitusi",
      sections: [
        {
          id: "s1",
          heading: "Bab I Pendahuluan",
          paragraphs: [
            { id: "p1", text: SAMPLE_TEXT },
            { id: "p2", text: SAMPLE_TEXT },
            { id: "p3", text: SAMPLE_TEXT },
          ],
        },
      ],
      references: [
        { id: "r1", citationText: "Modul Hukum Tata Negara, halaman 1-5." },
      ],
      config: BASE_CONFIG,
      minPages: 2,
      maxPages: 4,
    });

    expect(est.pages.length).toBeGreaterThanOrEqual(2);

    const pdfBytes = await renderAssignmentExportPdf({
      title: "Analisis Konstitusi",
      paperSize: "double_folio",
      estimation: est,
    });

    const header = Buffer.from(pdfBytes.subarray(0, 5)).toString("latin1");
    expect(header).toBe("%PDF-");
    expect(pdfBytes.byteLength).toBeGreaterThan(1000);
  });

  it("strips invalid citations from generated assignment drafts", () => {
    const docId = "11111111-1111-4111-8111-111111111111";
    const fakeDocId = "99999999-9999-4999-8999-999999999999";

    const sanitized = sanitizeAssignmentCitations(
      {
        sections: [
          {
            id: "s1",
            heading: "Pembahasan",
            paragraphs: [
              {
                id: "p1",
                text: "Kedaulatan rakyat diatur dalam konstitusi.",
                sourceRefs: [
                  { documentId: docId, pageNumber: 1 },
                  { documentId: docId, pageNumber: 55 },
                  { documentId: fakeDocId, pageNumber: 1 },
                ],
              },
            ],
          },
        ],
        references: [
          {
            id: "r1",
            documentId: docId,
            citationText: "Modul Kuliah (hlm. 1)",
            sourcePages: [1],
          },
          {
            id: "r2",
            documentId: fakeDocId,
            citationText: "Fabricated Reference",
            sourcePages: [1],
          },
        ],
        contentGaps: [],
      },
      [{ documentId: docId, pageCount: 4 }]
    );

    expect(sanitized.sections[0]!.paragraphs[0]!.sourceRefs).toEqual([
      { documentId: docId, pageNumber: 1 },
    ]);
    expect(sanitized.references).toHaveLength(1);
  });
});
