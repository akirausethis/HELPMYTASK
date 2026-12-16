# Implementation Roadmap, Risk Register & Cost Model

## 1. Phased Implementation Plan

| Phase | Scope & Deliverables | Exit Criteria / Verification |
| :--- | :--- | :--- |
| **Phase 0 (Current)** | Repo & environment audit, architecture docs, ERD, prompt specs, security design, risk register, roadmap | User approves Phase 0 baseline before Phase 1 starts |
| **Phase 1 — Foundation** | Initialize Git + workspace (`apps/web`, `apps/worker`, `packages/db`, `packages/ai`, `packages/core`, `packages/storage`), Next.js App Router + Tailwind + shadcn/ui tokens, Better Auth + Drizzle + Neon migrations, R2 client, Workspace CRUD, Dashboard & Settings shell | Auth E2E flow passes; Drizzle migrations run cleanly on Neon; R2 signed URL smoke test passes; `tsc --noEmit` & build pass |
| **Phase 2 — Document Intelligence** | Multi-PDF drag-and-drop multipart R2 upload, isolated worker extraction, scanned-page detection & OCR, table extraction, page-preserving chunking, `gemini-embedding-2` + `pgvector` HNSW search, Shared Knowledge Engine, Document Viewer | Integration tests with real native + scanned + Indonesian/English PDF fixtures; page citations verified; failed-job retry tested |
| **Phase 3 — Flashcards & Quizzes** | `flashcard-generation` & `quiz-generation` prompts + Zod validation, interactive card workspace (edit/add/delete/shuffle/SM-2), quiz workspace (5 question types, attempts, grounded explanations, retakes) | Grounded generation tests; duplicate detection; authorization tests across users |
| **Phase 4 — Active Recall** | Split-screen study & countdown timer (persistent across reloads, mobile responsive), explicit mic consent + MediaRecorder + R2 audio upload, `recall-transcription` (Deepgram `nova-3` word timestamps + low-confidence highlighting + transcript editing), `recall-evaluation` (9-dimension rubric + 2nd recall plan) | Audio upload -> STT word timestamps -> evidence-based evaluation E2E test with real audio fixture |
| **Phase 5 — Assignment Writer** | Double-folio config UI, `assignment-writing` grounded draft generation, deterministic `page-estimator.ts`, interactive paragraph/section editing & expand/shorten/reorder, simulated folio paper preview, worker PDF export & print stylesheet | Deterministic unit tests on page estimator; source-only reference validation; PDF export test |
| **Phase 6 — AI Podcast** | 6 podcast formats, `podcast-script-generation` editable script workspace, `podcast-audio-generation` via `gemini-3.8-flash-tts` + FFmpeg stitching/normalization, audio player & MP3 export | Script edit -> audio regeneration without re-analyzing PDFs; Indonesian & English multi-speaker audio output verified |
| **Phase 7 — AI Visual Learning** | `visual-storyboard` generation & editor, `visual-scene-generation` (`gemini-omni-1.2-flash` + Narrated Slide alternative), `visual-video-rendering` (FFmpeg clip/slide muxing + `.srt` subtitles + crossfades), preview & MP4 export | Concurrency-capped scene rendering; narrated-slide fallback verified & clearly labeled; MP4 playback & subtitle sync tested |
| **Phase 8 — Production Readiness** | Full security audit (IDOR/CSRF/prompt-injection/rate-limit), cost telemetry & quota enforcement, WCAG AA accessibility audit, Playwright E2E suite across all 15 critical scenarios, deployment runbooks | All 15 critical test scenarios pass against real integrations; Lighthouse/axe checks clean |

---

## 2. Background Processing Jobs Inventory (19 Inngest Functions)

Every job carries: `jobId`, `userId`, `workspaceId`, `idempotencyKey`, `status`, `progressPct`, bounded retries, timeout, structured error logging, cancellation check (where applicable), and `usage_records` metering.

1. `pdf-upload-finalization`
2. `pdf-text-extraction`
3. `pdf-ocr`
4. `pdf-page-rendering`
5. `document-chunking`
6. `document-embedding`
7. `document-understanding`
8. `visual-storyboard`
9. `visual-scene-generation`
10. `visual-video-rendering`
11. `podcast-script-generation`
12. `podcast-audio-generation`
13. `flashcard-generation`
14. `quiz-generation`
15. `recall-transcription`
16. `recall-evaluation`
17. `assignment-generation`
18. `export-generation`
19. `temporary-file-cleanup` (scheduled cron)

---

## 3. Risk Register & Mitigations

| Risk | Severity | Likelihood | Mitigation |
| :--- | :--- | :--- | :--- |
| **Video API quota / cost spikes or deprecation** (`gemini-omni-1.2-flash` Tier 1 is 8 RPM / 40 RPD; video output ~$0.07/s+) | High | High | Enforce pre-render cost estimate confirmation, strict workspace concurrency (`<= 2`), per-plan video second caps, and first-class **Narrated Slide Alternative** |
| **Serverless timeouts & missing FFmpeg on web host** | High | Certain | Offload FFmpeg, PDFium rendering, OCR, and PDF export to dedicated `apps/worker` container triggered by Inngest |
| **Scanned Indonesian/mixed PDFs with poor OCR** | Medium | High | Detect low text density or garbled glyphs per page; route only flagged pages to multimodal Gemini OCR; store confidence & never silently drop unreadable pages |
| **Prompt injection inside academic PDFs or transcripts** | High | Medium | Isolate untrusted content inside XML delimiters; enforce Zod schemas; validate every `documentId` and `pageNumber` citation server-side |
| **STT inaccuracy on Indonesian/English code-switching** | Medium | Medium | Use Deepgram `nova-3` multilingual with word-level confidence scores; highlight `< 0.72` words; allow user correction before/after evaluation; never claim 100% accuracy |
| **Neon connection exhaustion under parallel Inngest steps** | Medium | Medium | Use Neon pooled connection string (`-pooler`) for app/worker queries and direct URL only for Drizzle migrations |
| **Cross-tenant data leaks via R2 keys or API IDs** | Critical | Low | UUID primary keys, workspace membership checks on every route and Inngest job, private R2 bucket with 300s signed URLs |

---

## 4. Cost Model & Operational Guardrails

- **Document Analysis Caching:** `document_knowledge` caches results by `(workspace_id, context_hash, prompt_version)`; embeddings skip chunks with unchanged `content_hash`.
- **Tiered LLM Routing:** Use `gemini-3.6-flash` / `gemini-3.1-flash-lite` for chunk/flashcard work and reserve `gemini-3.8-flash` ($0.75/1M input, $3.75/1M output promo through Dec 2026; $1.50/$7.50 standard from Jan 2027) for deep understanding, evaluation, and academic writing.
- **Audio & Video Budgeting:**
  - Deepgram `nova-3` batch multilingual: ~$0.0052/min.
  - `gemini-3.8-flash-tts`: ~$0.50/1M input text + $9.00/1M output audio tokens (promo through Dec 2026; ~$0.0135/min at ~25 tokens/sec; doubles Jan 2027).
  - `gemini-omni-1.2-flash`: ~$12.00/1M video output tokens (~$0.07/sec 720p).
- **Pre-Flight Cost Estimation:** Visual Learning and Podcast Audio jobs compute estimated token/second cost and check `subscriptions` remaining quota before enqueueing.

---

## 5. Technical Limitations & Explicit Assumptions

1. **Assumptions:**
   - The user will provision Neon PostgreSQL, Cloudflare R2, Inngest, Google AI Studio (paid tier for video), and Deepgram accounts prior to integration testing in their respective phases.
   - A container/Node worker host (e.g., Railway, Fly.io, Cloud Run, or local Docker) will run `apps/worker` with FFmpeg installed for Phases 2, 5, 6, and 7.
   - Active Recall audio capture runs in modern browsers supporting `MediaRecorder` (`audio/webm;codecs=opus` or `audio/mp4` on Safari) over HTTPS (or `localhost`).
2. **Known Technical Limitations:**
   - Handwritten double-folio page counts are inherently estimates calibrated to configurable averages (`wordsPerLine`, `linesPerPage`, density) and cannot account for individual handwriting idiosyncrasies or hand-drawn diagrams.
   - AI video clip generation (`gemini-omni-1.2-flash`) has strict RPM/RPD caps (Tier 1: 40 RPD), so long multi-scene videos may queue or require the Narrated Slide alternative under heavy usage.
   - No local `ffmpeg` or `docker` binary is currently installed on this Windows machine (`c:\helpmytask`), so media worker integration tests in later phases will require installing FFmpeg/Docker locally or targeting a remote worker container.
