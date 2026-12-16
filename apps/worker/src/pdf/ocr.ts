import { GeminiOcrProvider } from "@helpmytask/ai";
import { createWorker } from "tesseract.js";

export interface PageOcrOutput {
  text: string;
  tables: Array<{ title?: string; markdown: string }>;
  confidenceScore: number | null;
  unreadable: boolean;
  warnings: string[];
  providerId: string;
  modelId: string;
}

/**
 * Runs OCR on a rendered page image.
 * Prefers Gemini multimodal OCR when GEMINI_API_KEY is configured,
 * with local Tesseract (eng+ind) fallback when configured or Gemini is absent.
 * Never claims OCR succeeded if extraction fails or returns illegible content.
 */
export async function runPageOcr(params: {
  imageBytes: Uint8Array;
  pageNumber: number;
}): Promise<PageOcrOutput> {
  if (process.env.GEMINI_API_KEY?.trim()) {
    try {
      const geminiOcr = new GeminiOcrProvider();
      const { modelId, result } = await geminiOcr.extractFromPageImage({
        imageBytes: params.imageBytes,
        mimeType: "image/png",
        pageNumber: params.pageNumber,
      });

      const warnings: string[] = [];
      if (result.warning) warnings.push(result.warning);
      if (result.unreadable) {
        warnings.push(`Page ${params.pageNumber} marked unreadable by OCR.`);
      }

      return {
        text: result.extractedText.trim(),
        tables: result.tables,
        confidenceScore: result.confidenceScore,
        unreadable: result.unreadable || result.extractedText.trim().length === 0,
        warnings,
        providerId: geminiOcr.providerId,
        modelId,
      };
    } catch (error) {
      return {
        text: "",
        tables: [],
        confidenceScore: 0,
        unreadable: true,
        warnings: [
          `Gemini OCR failed on page ${params.pageNumber}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        ],
        providerId: "google-gemini",
        modelId: process.env.AI_MODEL_OCR || "gemini-3.8-flash",
      };
    }
  }

  // Local Tesseract fallback (English + Indonesian)
  const worker = await createWorker(["eng", "ind"]);
  try {
    const res = await worker.recognize(Buffer.from(params.imageBytes));
    const text = res.data.text.trim();
    const confidence = Math.max(0, Math.min(1, res.data.confidence / 100));
    const unreadable = text.length < 10 || confidence < 0.35;

    return {
      text,
      tables: [],
      confidenceScore: confidence,
      unreadable,
      warnings: unreadable
        ? [
            `Local OCR produced low confidence (${Math.round(
              confidence * 100
            )}%) on page ${params.pageNumber}.`,
          ]
        : [],
      providerId: "tesseract-local",
      modelId: "tesseract-eng-ind",
    };
  } catch (error) {
    return {
      text: "",
      tables: [],
      confidenceScore: 0,
      unreadable: true,
      warnings: [
        `Local OCR failed on page ${params.pageNumber}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ],
      providerId: "tesseract-local",
      modelId: "tesseract-eng-ind",
    };
  } finally {
    await worker.terminate();
  }
}
