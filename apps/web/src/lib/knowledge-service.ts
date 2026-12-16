import { createHash } from "node:crypto";
import {
  buildDocumentUnderstandingPrompt,
  DOCUMENT_UNDERSTANDING_MODULE_ID,
  DOCUMENT_UNDERSTANDING_PROMPT_VERSION,
  GeminiEmbeddingProvider,
  GeminiLlmProvider,
  sanitizeSharedKnowledgeCitations,
} from "@helpmytask/ai";
import {
  NotFoundError,
  ValidationError,
  type SharedKnowledgeRepresentation,
} from "@helpmytask/core";
import {
  and,
  asc,
  documentChunks,
  documentKnowledge,
  documentPages,
  documents,
  eq,
  getDb,
  ilike,
  inArray,
  isNull,
  sql,
  usageRecords,
} from "@helpmytask/db";

const PROMPT_VERSION = `${DOCUMENT_UNDERSTANDING_MODULE_ID}@${DOCUMENT_UNDERSTANDING_PROMPT_VERSION}`;

export function computeKnowledgeContextHash(
  docs: Array<{ id: string; knowledgeVersion: number }>
): string {
  const canonical = [...docs]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((d) => `${d.id}:v${d.knowledgeVersion}`)
    .join("|");
  return createHash("sha256").update(canonical).digest("hex");
}

export async function synthesizeSharedKnowledge(params: {
  workspaceId: string;
  userId: string;
  documentIds: string[];
  language?: "en" | "id";
  forceRefresh?: boolean;
}): Promise<{
  cached: boolean;
  contextHash: string;
  promptVersion: string;
  modelId: string;
  knowledge: SharedKnowledgeRepresentation;
}> {
  const db = getDb();
  const uniqueDocIds = [...new Set(params.documentIds)];

  const docRows = await db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.workspaceId, params.workspaceId),
        inArray(documents.id, uniqueDocIds),
        isNull(documents.deletedAt)
      )
    );

  if (docRows.length !== uniqueDocIds.length) {
    throw new NotFoundError(
      "One or more selected documents were not found in this workspace"
    );
  }

  const notReady = docRows.filter(
    (d) =>
      d.ingestionStatus !== "ready" && d.ingestionStatus !== "understanding"
  );
  if (notReady.length > 0) {
    throw new ValidationError(
      "All selected documents must finish text extraction and chunking before knowledge synthesis",
      { pendingDocumentIds: notReady.map((d) => d.id) }
    );
  }

  const contextHash = computeKnowledgeContextHash(docRows);

  if (!params.forceRefresh) {
    const [existing] = await db
      .select()
      .from(documentKnowledge)
      .where(
        and(
          eq(documentKnowledge.workspaceId, params.workspaceId),
          eq(documentKnowledge.contextHash, contextHash),
          eq(documentKnowledge.promptVersion, PROMPT_VERSION)
        )
      )
      .limit(1);

    if (existing) {
      return {
        cached: true,
        contextHash,
        promptVersion: existing.promptVersion,
        modelId: existing.modelId,
        knowledge:
          existing.knowledgePayload as unknown as SharedKnowledgeRepresentation,
      };
    }
  }

  const pageRows = await db
    .select({
      documentId: documentPages.documentId,
      pageNumber: documentPages.pageNumber,
      extractionMethod: documentPages.extractionMethod,
    })
    .from(documentPages)
    .where(inArray(documentPages.documentId, uniqueDocIds))
    .orderBy(asc(documentPages.pageNumber));

  const unreadableByDoc = new Map<string, number[]>();
  for (const p of pageRows) {
    if (p.extractionMethod === "unreadable") {
      const list = unreadableByDoc.get(p.documentId) ?? [];
      list.push(p.pageNumber);
      unreadableByDoc.set(p.documentId, list);
    }
  }

  const chunkRows = await db
    .select({
      documentId: documentChunks.documentId,
      pageStart: documentChunks.pageStart,
      sectionHeading: documentChunks.sectionHeading,
      content: documentChunks.content,
    })
    .from(documentChunks)
    .where(inArray(documentChunks.documentId, uniqueDocIds))
    .orderBy(asc(documentChunks.documentId), asc(documentChunks.chunkIndex))
    .limit(160);

  if (chunkRows.length === 0) {
    throw new ValidationError(
      "Selected documents have no readable text chunks yet. Open the document and click Reprocess to extract text with OCR."
    );
  }

  const targetLanguage: "en" | "id" =
    params.language ??
    (docRows.some((d) => d.detectedLanguage === "id") ? "id" : "en");

  const prompt = buildDocumentUnderstandingPrompt({
    language: targetLanguage,
    documentsMeta: docRows.map((d) => ({
      documentId: d.id,
      title: d.title,
      pageCount: d.pageCount ?? 1,
      unreadablePages: unreadableByDoc.get(d.id) ?? [],
    })),
    sourceChunks: chunkRows.map((c) => ({
      documentId: c.documentId,
      pageNumber: c.pageStart,
      heading: c.sectionHeading ?? undefined,
      text: c.content,
    })),
  });

  const llm = new GeminiLlmProvider();
  const generated = await llm.generateStructured({
    tier: "deep-reasoning",
    systemPrompt: prompt.systemPrompt,
    userPrompt: prompt.userPrompt,
    schema: prompt.schema,
    temperature: 0.15,
  });

  const { sanitized } = sanitizeSharedKnowledgeCitations(
    generated.data,
    docRows.map((d) => ({
      documentId: d.id,
      pageCount: d.pageCount ?? 1,
    }))
  );

  await db
    .insert(documentKnowledge)
    .values({
      workspaceId: params.workspaceId,
      contextHash,
      documentIds: uniqueDocIds.sort(),
      promptVersion: PROMPT_VERSION,
      modelId: generated.modelId,
      knowledgePayload: sanitized as unknown as Record<string, unknown>,
    })
    .onConflictDoUpdate({
      target: [
        documentKnowledge.workspaceId,
        documentKnowledge.contextHash,
        documentKnowledge.promptVersion,
      ],
      set: {
        modelId: generated.modelId,
        knowledgePayload: sanitized as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      },
    });

  const totalTokens =
    generated.usage.inputTokens + generated.usage.outputTokens;
  if (totalTokens > 0) {
    await db.insert(usageRecords).values({
      userId: params.userId,
      workspaceId: params.workspaceId,
      category: "llm_tokens",
      provider: llm.providerId,
      modelId: generated.modelId,
      units: totalTokens,
      metadata: {
        module: DOCUMENT_UNDERSTANDING_MODULE_ID,
        contextHash,
        inputTokens: generated.usage.inputTokens,
        outputTokens: generated.usage.outputTokens,
      },
    });
  }

  return {
    cached: false,
    contextHash,
    promptVersion: PROMPT_VERSION,
    modelId: generated.modelId,
    knowledge: sanitized,
  };
}

export async function searchWorkspaceKnowledge(params: {
  workspaceId: string;
  query: string;
  documentIds?: string[];
  limit: number;
}) {
  const db = getDb();

  const filters = [
    eq(documentChunks.workspaceId, params.workspaceId),
    isNull(documents.deletedAt),
  ];
  if (params.documentIds && params.documentIds.length > 0) {
    filters.push(inArray(documentChunks.documentId, params.documentIds));
  }

  // Try semantic pgvector cosine search first when GEMINI_API_KEY is available
  if (process.env.GEMINI_API_KEY?.trim()) {
    try {
      const embedder = new GeminiEmbeddingProvider();
      const { vectors } = await embedder.embedTexts([params.query]);
      const queryVector = vectors[0];

      if (queryVector && queryVector.length === 1536) {
        const vectorLiteral = `[${queryVector.join(",")}]`;
        const semanticRows = await db
          .select({
            chunkId: documentChunks.id,
            documentId: documentChunks.documentId,
            documentTitle: documents.title,
            pageStart: documentChunks.pageStart,
            pageEnd: documentChunks.pageEnd,
            sectionHeading: documentChunks.sectionHeading,
            content: documentChunks.content,
            similarity: sql<number>`1 - (${documentChunks.embedding} <=> ${vectorLiteral}::vector)`,
          })
          .from(documentChunks)
          .innerJoin(documents, eq(documents.id, documentChunks.documentId))
          .where(
            and(...filters, sql`${documentChunks.embedding} IS NOT NULL`)
          )
          .orderBy(sql`${documentChunks.embedding} <=> ${vectorLiteral}::vector`)
          .limit(params.limit);

        if (semanticRows.length > 0) {
          return {
            mode: "semantic_pgvector" as const,
            results: semanticRows,
          };
        }
      }
    } catch (err) {
      console.warn(
        "[SEARCH_SEMANTIC_FALLBACK]",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  // Fallback keyword search across chunks
  const pattern = `%${params.query}%`;
  const keywordRows = await db
    .select({
      chunkId: documentChunks.id,
      documentId: documentChunks.documentId,
      documentTitle: documents.title,
      pageStart: documentChunks.pageStart,
      pageEnd: documentChunks.pageEnd,
      sectionHeading: documentChunks.sectionHeading,
      content: documentChunks.content,
    })
    .from(documentChunks)
    .innerJoin(documents, eq(documents.id, documentChunks.documentId))
    .where(and(...filters, ilike(documentChunks.content, pattern)))
    .limit(params.limit);

  return {
    mode: "keyword" as const,
    results: keywordRows.map((row) => ({
      ...row,
      similarity: null as number | null,
    })),
  };
}
