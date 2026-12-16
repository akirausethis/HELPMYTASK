# Document Processing & Shared Knowledge Engine

## 1. Supported Inputs & Guarantees

- **Document Types:** Native-text PDFs, fully scanned image PDFs, and mixed PDFs (some pages native text, some scanned figures/pages).
- **Languages:** Indonesian (`id`) and English (`en`), including bilingual academic papers.
- **Scale:** Multi-PDF simultaneous drag-and-drop uploads; large PDFs (100+ pages) handled via multipart upload and chunked/page-batched background execution.
- **Non-Negotiable Invariants:**
  - Every `document_pages` row retains exact `page_number` (1-indexed) and `extraction_method`.
  - Every `document_chunks` row retains `document_id`, `page_start`, and `page_end`.
  - Pages are **never silently discarded**: unreadable or failed OCR pages are recorded with `extraction_method = 'unreadable'` and explicit warnings in `warnings_json`.

---

## 2. 12-Step Ingestion Pipeline (Durable Inngest Workflow)

```mermaid
flowchart LR
    U1["1. Client + Server Validation"] --> U2["2. Presigned Multipart R2 Upload"]
    U2 --> U3["3. Create Document & Job Rows"]
    U3 --> J1["4. pdf-upload-finalization (Verify size, magic bytes, SHA-256)"]
    J1 --> J2["5. pdf-text-extraction (Per-page text + density analysis)"]
    J2 --> J3{"6. Scanned Page Detected?"}
    J3 -->|"Yes"| J4["7. pdf-page-rendering & pdf-ocr"]
    J3 -->|"No"| J5["8. Normalize + Extract Tables"]
    J4 --> J5
    J5 --> J6["9. document-chunking (Page-bounded semantic chunks)"]
    J6 --> J7["10. document-embedding (Batch Gemini Embedding 2)"]
    J7 --> J8["11. document-understanding (Shared Knowledge Engine)"]
    J8 --> J9["12. Mark Document Ready / Recoverable Failed"]
```

### Stage-by-Stage Details

1. **Client & Server Pre-Validation:** Verify `.pdf` extension, MIME `application/pdf`, max file size per plan (e.g., 50 MB Free / 200 MB Pro), workspace ownership, and quota availability before issuing presigned upload URLs.
2. **Direct R2 Multipart Upload:** Browser uploads parts directly to private Cloudflare R2 via presigned URLs (`expiresIn: 600s`) and calls `/api/documents/upload?action=complete`.
3. **Metadata Persistence:** Insert `documents` (`ingestion_status = 'uploaded'`) and `document_processing_jobs`, then emit `document/uploaded` to Inngest.
4. **`pdf-upload-finalization` (Worker):** Stream first bytes from R2 to verify `%PDF-` magic header, compute/confirm SHA-256 hash, inspect page count, and reject encrypted/corrupted files cleanly with recoverable error codes. Check workspace SHA-256 duplicates to warn or reuse cached analysis where appropriate.
5. **`pdf-text-extraction` (Worker):** Extract text page-by-page using isolated PDF parsing (`pdfjs-dist` / Poppler worker). Record character count, whitespace ratio, font glyph coverage, and bounding-box tables per page.
6. **Scanned Page Detection Heuristic:** Flag a page for OCR when:
   - `char_count < 40` AND embedded raster image area covers `> 35%` of page area, OR
   - Extracted text exhibits garbled/CID-unmapped glyph ratio `> 25%`.
7. **`pdf-page-rendering` & `pdf-ocr` (Worker + AI Adapter):** Render flagged pages (plus thumbnail previews for document viewer) to WebP/PNG in R2. Run OCR strictly on flagged pages via Multimodal Gemini OCR (`gemini-3.8-flash` / `gemini-2.5-flash` vision) or local Tesseract (`ind+eng`) fallback. Store confidence score and exact `extraction_method` (`ocr` or `hybrid` or `unreadable`).
8. **Content Normalization & Table Extraction:** Strip recurring running headers/footers detected across consecutive pages without altering page numbers, preserve table structure in Markdown/JSON in `document_pages.tables_json`, and detect dominant language (`id` vs `en`).
9. **`document-chunking` (Idempotent Step):** Split normalized page text into overlapping chunks (`~600–800 tokens`, `~100-token` overlap) while **never crossing document boundaries** and **recording exact `page_start` and `page_end`** (preferring single-page or section-aligned boundaries).
10. **`document-embedding` (Batched Step):** Batch chunks to `gemini-embedding-2` (1,536 dimensions) and store vectors in `document_chunks.embedding`. Skip chunks whose `content_hash` already has an embedding with the active `embedding_model`.
11. **`document-understanding` (Shared Knowledge Engine):** Synthesize structured knowledge into `document_knowledge` keyed by `(workspace_id, context_hash, prompt_version)`.
12. **Completion / Failure Recovery:** Mark `documents.ingestion_status = 'ready'` (or `'failed'` with structured `error_code` + retry action from the last failed stage).

---

## 3. Shared Knowledge Engine Specification

The Shared Knowledge Engine generates a reusable, Zod-validated JSON document representation stored in `document_knowledge.knowledge_payload`:

```typescript
interface SharedKnowledgeRepresentation {
  schemaVersion: "1.0.0";
  language: "id" | "en" | "mixed";
  executiveSummary: string;
  hierarchicalOutline: Array<{
    id: string;
    title: string;
    level: number;
    pageStart: number;
    pageEnd: number;
    children?: unknown[];
  }>;
  mainTopics: Array<{
    id: string;
    name: string;
    summary: string;
    subtopics: string[];
    sourceRefs: SourceRef[];
  }>;
  keyConcepts: Array<{
    id: string;
    term: string;
    definition: string;
    importance: "core" | "supporting";
    sourceRefs: SourceRef[];
  }>;
  terminologyAndNames: Array<{
    termOrName: string;
    category: "person" | "organization" | "method" | "terminology" | "law_or_standard";
    context: string;
    sourceRefs: SourceRef[];
  }>;
  processesAndSequences: Array<{
    name: string;
    steps: Array<{ order: number; description: string; sourceRefs: SourceRef[] }>;
  }>;
  conceptRelationships: Array<{
    fromConceptId: string;
    relation: string;
    toConceptId: string;
    sourceRefs: SourceRef[];
  }>;
  importantNumbersAndFacts: Array<{
    statement: string;
    value: string;
    sourceRefs: SourceRef[];
  }>;
  unreadableOrUncertainSections: Array<{
    documentId: string;
    pageNumber: number;
    reason: string;
  }>;
}
```

### Multi-Document Context Combination

When a user selects multiple documents `[docA, docB, docC]` for any module:
1. Compute deterministic `context_hash = sha256(sorted(docIds + knowledgeVersions))`.
2. Check `document_knowledge` cache for `(workspace_id, context_hash, prompt_version)`.
3. If missing, merge individual document knowledge graphs + top retrieved chunks via a cross-document synthesis pass (tracking cross-document conflicts/synergies while preserving per-document `documentId` + `pageNumber` citations).
4. All 5 product modules consume this unified representation + hybrid retrieval (`pgvector` cosine + PostgreSQL full-text search) for page-specific grounding.
