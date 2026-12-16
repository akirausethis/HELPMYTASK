import { z } from "zod";
import {
  getModelRoutingConfig,
  resolveModelForTier,
  type EmbeddingProvider,
  type LlmGenerateOptions,
  type LlmProvider,
  type SttWordToken,
  type TokenUsageMetrics,
} from "../types";
import {
  getGeminiClient,
  getTierCandidateModels,
  runWithGeminiFallback,
  type GeminiTier,
} from "./gemini-resilience";

function stripSchemaMeta(schemaObj: unknown): unknown {
  if (Array.isArray(schemaObj)) {
    return schemaObj.map(stripSchemaMeta);
  }
  if (schemaObj && typeof schemaObj === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schemaObj)) {
      if (k === "$schema" || k === "additionalProperties") continue;
      out[k] = stripSchemaMeta(v);
    }
    return out;
  }
  return schemaObj;
}

/**
 * Builds the JSON-output config. When `structured` is false (the model rejected the
 * schema as too complex), we fall back to plain JSON mode and describe the schema in
 * the system instruction instead. Output is still validated with Zod afterwards.
 */
function buildJsonConfig(params: {
  systemInstruction: string;
  temperature: number;
  jsonSchema: unknown;
  structured: boolean;
}) {
  if (params.structured) {
    return {
      systemInstruction: params.systemInstruction,
      temperature: params.temperature,
      responseMimeType: "application/json",
      responseJsonSchema: params.jsonSchema,
    };
  }
  return {
    systemInstruction: `${params.systemInstruction}\n\nReturn ONLY one JSON object (no markdown fences) that conforms exactly to this JSON Schema:\n${JSON.stringify(params.jsonSchema)}`,
    temperature: params.temperature,
    responseMimeType: "application/json",
  };
}

function parseJsonLoose(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");
  return JSON.parse(trimmed);
}

function tierFor(tier: LlmGenerateOptions<unknown>["tier"]): GeminiTier {
  return tier;
}

export class GeminiLlmProvider implements LlmProvider {
  public readonly providerId = "google-gemini";

  async generateStructured<TOutput>(
    options: LlmGenerateOptions<TOutput>
  ): Promise<{
    modelId: string;
    data: TOutput;
    usage: TokenUsageMetrics;
  }> {
    const ai = getGeminiClient();
    const jsonSchema = stripSchemaMeta(z.toJSONSchema(options.schema));
    const temperature = options.temperature ?? 0.2;

    const {
      modelId,
      result: response,
      structured,
    } = await runWithGeminiFallback(
      getTierCandidateModels(tierFor(options.tier)),
      (candidateModel, ctx) =>
        ai.models.generateContent({
          model: candidateModel,
          contents: options.userPrompt,
          config: buildJsonConfig({
            systemInstruction: options.systemPrompt,
            temperature,
            jsonSchema,
            structured: ctx.structured,
          }),
        }),
      { label: "llm" }
    );

    const rawText = response.text?.trim() ?? "";
    const usage: TokenUsageMetrics = {
      inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
      cachedTokens: response.usageMetadata?.cachedContentTokenCount ?? 0,
    };

    try {
      let parsedJson: unknown = null;
      let parseError: string | null = null;
      try {
        parsedJson = parseJsonLoose(rawText);
      } catch (e) {
        parseError = e instanceof Error ? e.message : "Invalid JSON";
      }

      if (parsedJson !== null) {
        const validated = options.schema.safeParse(parsedJson);
        if (validated.success) {
          return { modelId, data: validated.data, usage };
        }
        parseError = JSON.stringify(validated.error.flatten()).slice(0, 4000);
      }

      // Single bounded repair pass (same model, same structured mode that worked)
      const { result: repairResponse } = await runWithGeminiFallback(
        [modelId, ...getTierCandidateModels(tierFor(options.tier))],
        (candidateModel, ctx) =>
          ai.models.generateContent({
            model: candidateModel,
            contents: `Repair the following JSON so it matches the schema.\nValidation errors: ${parseError}\nOriginal JSON:\n${rawText.slice(0, 60_000)}`,
            config: buildJsonConfig({
              systemInstruction:
                "Return ONLY valid JSON fixing the schema validation errors. Do not invent new factual claims.",
              temperature: 0,
              jsonSchema,
              structured: structured && ctx.structured,
            }),
          }),
        { label: "llm-repair" }
      );

      const repairedRaw = repairResponse.text?.trim() ?? "";
      const repaired = options.schema.parse(parseJsonLoose(repairedRaw));
      return {
        modelId,
        data: repaired,
        usage: {
          inputTokens:
            usage.inputTokens +
            (repairResponse.usageMetadata?.promptTokenCount ?? 0),
          outputTokens:
            usage.outputTokens +
            (repairResponse.usageMetadata?.candidatesTokenCount ?? 0),
          cachedTokens: usage.cachedTokens,
        },
      };
    } catch (err) {
      throw new Error(
        `Gemini structured output failed validation for model ${modelId}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  public readonly providerId = "google-gemini";

  async embedTexts(inputs: string[]): Promise<{
    modelId: string;
    vectors: number[][];
    inputTokens: number;
  }> {
    if (inputs.length === 0) {
      return {
        modelId: resolveModelForTier("embedding"),
        vectors: [],
        inputTokens: 0,
      };
    }

    const ai = getGeminiClient();
    const config = getModelRoutingConfig();
    const modelId = config.embeddingModel;
    const batchSize = 32;
    const allVectors: number[][] = [];
    let totalTokens = 0;

    for (let i = 0; i < inputs.length; i += batchSize) {
      const batch = inputs.slice(i, i + batchSize);
      const response = await ai.models.embedContent({
        model: modelId,
        contents: batch,
        config: {
          outputDimensionality: config.embeddingDimensions,
        },
      });

      const embeddings = response.embeddings ?? [];
      for (const emb of embeddings) {
        allVectors.push(emb.values ?? []);
      }
      totalTokens += response.usageMetadata?.promptTokenCount ?? 0;
    }

    return {
      modelId,
      vectors: allVectors,
      inputTokens: totalTokens,
    };
  }
}

const ocrPageResultSchema = z.object({
  extractedText: z.string(),
  tables: z.array(
    z.object({
      title: z.string().optional(),
      markdown: z.string(),
    })
  ),
  confidenceScore: z.number().min(0).max(1),
  unreadable: z.boolean(),
  warning: z.string().nullable(),
});

export type OcrPageResult = z.infer<typeof ocrPageResultSchema>;

const batchOcrResultSchema = z.object({
  pages: z.array(
    z.object({
      pageNumber: z.number().int().min(1),
      extractedText: z.string(),
      tables: z
        .array(
          z.object({
            title: z.string().optional(),
            markdown: z.string(),
          })
        )
        .optional()
        .default([]),
      unreadable: z.boolean().default(false),
      warning: z.string().nullable().optional(),
    })
  ),
});

export type BatchOcrPageItem = z.infer<
  typeof batchOcrResultSchema
>["pages"][number];

export class GeminiOcrProvider {
  public readonly providerId = "google-gemini";

  async extractFromPageImage(params: {
    imageBytes: Uint8Array;
    mimeType: "image/png" | "image/webp" | "image/jpeg";
    pageNumber: number;
  }): Promise<{
    modelId: string;
    result: OcrPageResult;
    usage: TokenUsageMetrics;
  }> {
    const ai = getGeminiClient();
    const jsonSchema = stripSchemaMeta(z.toJSONSchema(ocrPageResultSchema));

    const { modelId, result: response } = await runWithGeminiFallback(
      getTierCandidateModels("fast-structured"),
      (candidateModel, ctx) =>
        ai.models.generateContent({
          model: candidateModel,
          contents: [
            {
              inlineData: {
                mimeType: params.mimeType,
                data: Buffer.from(params.imageBytes).toString("base64"),
              },
            },
            {
              text: `Transcribe all readable text and tables from page ${params.pageNumber} faithfully in the original language (Indonesian or English). Do NOT translate, summarize, or guess obscured text. If parts or the entire page are illegible, set unreadable=true when illegible and describe the issue in warning.`,
            },
          ],
          config: buildJsonConfig({
            systemInstruction:
              "You are a precise academic OCR engine. Output strictly valid JSON. Never fabricate unreadable words.",
            temperature: 0,
            jsonSchema,
            structured: ctx.structured,
          }),
        }),
      { label: "ocr-page" }
    );

    const raw = response.text?.trim() ?? "{}";
    const result = ocrPageResultSchema.parse(parseJsonLoose(raw));
    return {
      modelId,
      result,
      usage: {
        inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
      },
    };
  }

  /**
   * Fast batched OCR over a multi-page PDF slice (e.g. 8 scanned pages in a single call).
   * Uses Gemini's native PDF decoder + automatic 429 model fallback.
   */
  async extractBatchFromPdfSlice(params: {
    pdfSliceBytes: Uint8Array;
    pageNumbers: number[];
  }): Promise<{
    modelId: string;
    pages: BatchOcrPageItem[];
    usage: TokenUsageMetrics;
  }> {
    const ai = getGeminiClient();
    const jsonSchema = stripSchemaMeta(z.toJSONSchema(batchOcrResultSchema));
    const pageList = params.pageNumbers.join(", ");

    const { modelId, result: response } = await runWithGeminiFallback(
      getTierCandidateModels("fast-structured"),
      (candidateModel, ctx) =>
        ai.models.generateContent({
          model: candidateModel,
          contents: [
            {
              inlineData: {
                mimeType: "application/pdf",
                data: Buffer.from(params.pdfSliceBytes).toString("base64"),
              },
            },
            {
              text: `This PDF slice contains ${params.pageNumbers.length} pages corresponding in exact order to original page numbers: [${pageList}].
Transcribe ALL readable text (and any tables as markdown) from EVERY page faithfully in the original language (Indonesian or English), reading the page IMAGES.
Rules:
- IGNORE any hidden/embedded text layer in the PDF; it may be corrupted. Transcribe only what is visually printed.
- Preserve exact headings, paragraphs, numbers, citations, and footnotes.
- Do NOT translate, summarize, or skip pages. Never output Chinese/Japanese characters unless they are visibly printed.
- Return exactly ${params.pageNumbers.length} entries in "pages", setting each entry's "pageNumber" to the matching original page number from [${pageList}].
- If a page is blank or completely illegible, set unreadable=true and extractedText="".`,
            },
          ],
          config: buildJsonConfig({
            systemInstruction:
              "You are a high-accuracy academic OCR engine. Output strictly valid JSON matching the schema. Never fabricate obscured text.",
            temperature: 0,
            jsonSchema,
            structured: ctx.structured,
          }),
        }),
      { label: "ocr-batch" }
    );

    const parsed = batchOcrResultSchema.parse(
      parseJsonLoose(response.text?.trim() || '{"pages":[]}')
    );
    return {
      modelId,
      pages: parsed.pages,
      usage: {
        inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
      },
    };
  }

  /**
   * Fallback batched OCR over rendered page PNGs when a PDF cannot be sliced by pdf-lib.
   */
  async extractBatchFromPageImages(params: {
    items: Array<{
      pageNumber: number;
      imageBytes: Uint8Array;
      mimeType: "image/png" | "image/jpeg";
    }>;
  }): Promise<{
    modelId: string;
    pages: BatchOcrPageItem[];
    usage: TokenUsageMetrics;
  }> {
    const ai = getGeminiClient();
    const jsonSchema = stripSchemaMeta(z.toJSONSchema(batchOcrResultSchema));
    const pageList = params.items.map((i) => i.pageNumber).join(", ");

    const contentParts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];
    for (const item of params.items) {
      contentParts.push({ text: `--- ORIGINAL PAGE ${item.pageNumber} ---` });
      contentParts.push({
        inlineData: {
          mimeType: item.mimeType,
          data: Buffer.from(item.imageBytes).toString("base64"),
        },
      });
    }
    contentParts.push({
      text: `Transcribe ALL readable text from each of the ${params.items.length} pages (${pageList}) faithfully in the original language. Return strict JSON with one item per pageNumber.`,
    });

    const { modelId, result: response } = await runWithGeminiFallback(
      getTierCandidateModels("fast-structured"),
      (candidateModel, ctx) =>
        ai.models.generateContent({
          model: candidateModel,
          contents: contentParts,
          config: buildJsonConfig({
            systemInstruction:
              "You are a high-accuracy academic OCR engine. Output strictly valid JSON. Never fabricate obscured text.",
            temperature: 0,
            jsonSchema,
            structured: ctx.structured,
          }),
        }),
      { label: "ocr-images" }
    );

    const parsed = batchOcrResultSchema.parse(
      parseJsonLoose(response.text?.trim() || '{"pages":[]}')
    );
    return {
      modelId,
      pages: parsed.pages,
      usage: {
        inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
      },
    };
  }
}

const geminiSttSchema = z.object({
  languageDetected: z.string(),
  verbatimText: z.string(),
  meanConfidence: z.number().min(0).max(1),
  uncertainWords: z.array(z.string()),
});

const FILLER_SET = new Set([
  "um",
  "uh",
  "erm",
  "hmm",
  "like",
  "anu",
  "eee",
  "eh",
  "em",
  "gitu",
  "kayak",
]);

/**
 * Multimodal Gemini audio transcription provider used cleanly as fallback
 * when DEEPGRAM_API_KEY is not configured. Never fabricates missing speech.
 */
export class GeminiSttProvider {
  public readonly providerId = "google-gemini-audio";

  async transcribeBuffer(params: {
    audioBytes: Uint8Array;
    mimeType: string;
    language: "en" | "id" | "auto";
    durationSec: number;
    verbatim: boolean;
  }): Promise<{
    modelId: string;
    languageDetected: string;
    verbatimText: string;
    meanConfidence: number;
    words: SttWordToken[];
  }> {
    const ai = getGeminiClient();
    const jsonSchema = stripSchemaMeta(z.toJSONSchema(geminiSttSchema));

    const langHint =
      params.language === "id"
        ? "Primary expected language: Bahasa Indonesia (may include English academic terms)."
        : params.language === "en"
        ? "Primary expected language: English."
        : "Auto-detect spoken language (Indonesian or English).";

    const { modelId, result: response } = await runWithGeminiFallback(
      getTierCandidateModels("deep-reasoning"),
      (candidateModel, ctx) =>
        ai.models.generateContent({
          model: candidateModel,
          contents: [
            {
              inlineData: {
                mimeType: params.mimeType.split(";")[0] || "audio/webm",
                data: Buffer.from(params.audioBytes).toString("base64"),
              },
            },
            {
              text: `${langHint}
Transcribe this student Active Recall voice explanation faithfully.
Rules:
- Preserve exact spoken wording${params.verbatim ? " including filler words (um, uh, eee, anu)" : ""}.
- Keep punctuation faithful to spoken pauses.
- NEVER invent, embellish, or fabricate missing speech. If the recording is silent or unintelligible, return verbatimText as "[inaudible]" and meanConfidence <= 0.3.
- List any unclear or low-confidence words in uncertainWords.
- Never claim 100% accuracy (cap meanConfidence at 0.96).`,
            },
          ],
          config: buildJsonConfig({
            systemInstruction:
              "You are a faithful academic speech-to-text transcriber. Output strictly valid JSON.",
            temperature: 0,
            jsonSchema,
            structured: ctx.structured,
          }),
        }),
      { label: "stt" }
    );

    const parsed = geminiSttSchema.parse(
      parseJsonLoose(response.text?.trim() || "{}")
    );
    const uncertainSet = new Set(
      parsed.uncertainWords.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ""))
    );

    const tokens = parsed.verbatimText
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const totalMs = Math.max(1000, Math.round(params.durationSec * 1000));
    const stepMs = tokens.length > 0 ? Math.floor(totalMs / tokens.length) : 0;

    const words: SttWordToken[] = tokens.map((tok, idx) => {
      const normalized = tok.toLowerCase().replace(/[^a-z0-9]/g, "");
      const isUncertain =
        tok.includes("[inaudible]") || uncertainSet.has(normalized);
      return {
        wordIndex: idx,
        word: normalized || tok.toLowerCase(),
        punctuatedWord: tok,
        startMs: idx * stepMs,
        endMs: Math.min(totalMs, (idx + 1) * stepMs),
        confidence: isUncertain
          ? 0.55
          : Math.min(0.96, Math.max(0.4, parsed.meanConfidence)),
        isFiller: FILLER_SET.has(normalized),
      };
    });

    return {
      modelId,
      languageDetected: parsed.languageDetected || params.language,
      verbatimText: parsed.verbatimText.trim(),
      meanConfidence: Math.min(0.96, parsed.meanConfidence),
      words,
    };
  }
}
