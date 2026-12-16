import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PageEstimationResult } from "@helpmytask/core";

/**
 * Renders an Assignment Draft + Simulated Folio Pagination into a clean
 * multi-page PDF document using pdf-lib.
 */
export async function renderAssignmentExportPdf(params: {
  title: string;
  paperSize: "double_folio" | "folio_f4" | "a4";
  estimation: PageEstimationResult;
}): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Page size in PDF points (1 mm = 2.83465 pt)
  const mmToPt = 2.83465;
  const dimsMm =
    params.paperSize === "a4"
      ? { w: 210, h: 297 }
      : { w: 215, h: 330 };

  const pageWidth = dimsMm.w * mmToPt;
  const pageHeight = dimsMm.h * mmToPt;

  for (const folioPage of params.estimation.pages) {
    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    const marginLeft = 56;
    const marginRight = 42;
    let cursorY = pageHeight - 52;

    // Subtle ruled folio header + footer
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

    const usableLines = folioPage.lines;
    const lineStep = Math.min(
      20,
      Math.max(13, (pageHeight - 105) / Math.max(1, params.estimation.linesPerPage))
    );

    for (const line of usableLines) {
      // Draw subtle folio horizontal rule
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

        // Sanitize to WinAnsi-safe ASCII/Latin-1 range for StandardFonts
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

  return pdfDoc.save();
}
