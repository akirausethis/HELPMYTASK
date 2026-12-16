# System Architecture

## 1. Architectural Principles

1. **One Source of Knowledge, Five Consumers:** Every PDF is parsed, OCR'd (when needed), chunked with page boundaries, embedded, and synthesized once into a versioned **Shared Knowledge Representation**. Visual Learning, Podcasts, Flashcards & Quizzes, Active Recall, and Assignment Writer all read from this shared layer instead of re-parsing PDFs.
2. **Zero Binary Blobs in PostgreSQL:** Original PDFs, rendered page previews, student voice recordings, TTS audio, and generated video clips reside exclusively in private **Cloudflare R2** buckets. PostgreSQL stores only object keys, metadata, hashes, and structured text/JSONB configs.
3. **Async-First Long Operations:** HTTP routes validate auth, ownership, and quotas, persist initial records, emit durable **Inngest** events, and return `202 Accepted` with job IDs. Heavy CPU/media operations (PDF rendering, OCR, FFmpeg muxing) execute in a dedicated **Media & Document Worker** service rather than inside short-lived serverless web routes.
4. **Provider-Independent AI Layer:** Application services depend on typed TypeScript interfaces (`LlmProvider`, `EmbeddingProvider`, `VideoProvider`, `TtsProvider`, `SttProvider`) registered via a central provider registry—never hardcoded model IDs scattered through features.
5. **Untrusted Content Isolation:** Uploaded PDFs, OCR outputs, and voice transcripts are strictly treated as untrusted data. Prompt templates delimit source blocks structurally and never allow document text to alter system instructions.

---

## 2. High-Level System Topology

```mermaid
flowchart TB
    Browser["Next.js Web Client (React, Tailwind, shadcn/ui, Motion, Zustand, TanStack Query)"]
    NextAPI["Next.js App Router & Route Handlers (Auth, Zod Validation, Signed URLs, REST APIs)"]
    BetterAuth["Better Auth (Drizzle Adapter)"]
    Neon["Neon PostgreSQL + pgvector (HNSW)"]
    R2["Cloudflare R2 Private Bucket (PDFs, Pages, Audio, Video, Exports)"]
    Inngest["Inngest Durable Workflows (Retries, Concurrency, Idempotency)"]
    Worker["Dedicated Media & PDF Worker (FFmpeg, Isolated PDF/OCR, PDF Export)"]
    AI["Provider-Independent AI Gateway (Gemini LLM, Gemini Embedding 2, Gemini Omni, Gemini TTS, Deepgram STT)"]

    Browser <-->|"HTTPS JSON / SSE / Polling"| NextAPI
    Browser <-->|"Presigned Multipart PUT / Signed GET"| R2
    NextAPI <--> BetterAuth
    BetterAuth <--> Neon
    NextAPI <--> Neon
    NextAPI -->|"Emit Events"| Inngest
    Inngest -->|"Invoke Steps"| NextAPI
    Inngest -->|"Dispatch Heavy Jobs"| Worker
    Worker <-->|"Stream Objects"| R2
    Worker <--> Neon
    NextAPI --> AI
    Worker --> AI
```

---

## 3. Repository & Codebase Structure (Target Layout)

To separate web serverless concerns from CPU-intensive PDF/FFmpeg worker execution while sharing schemas, prompts, and AI adapters cleanly, the repository will use a clean workspace structure (with `npm` or `pnpm` workspaces):

```text
helpmytask/
├── apps/
│   ├── web/                      # Next.js App Router (UI + API routes + Inngest serve)
│   │   ├── src/app/              # App Router pages & /api/* route handlers
│   │   ├── src/components/       # Design system primitives & feature components
│   │   ├── src/features/         # Client hooks, Zustand stores, feature views
│   │   └── src/inngest/          # Inngest workflow orchestrators
│   └── worker/                   # Node/Container worker for FFmpeg, isolated PDF/OCR, exports
│       ├── src/jobs/             # HTTP/Queue handlers triggered by Inngest steps
│       └── src/media/            # FFmpeg pipelines, slide renderer, PDF export generator
├── packages/
│   ├── db/                       # Drizzle schema, migrations, pgvector queries, connection
│   ├── ai/                       # Provider-independent interfaces, Gemini/Deepgram/TTS adapters, prompt templates & Zod schemas
│   ├── core/                     # Shared domain types, page-estimation engine, error codes, rate-limit rules
│   └── storage/                  # Cloudflare R2 S3 client, multipart helpers, signed URL utilities
├── docs/                         # Architecture & product specifications
└── tests/                        # Unit, integration, API, DB, and E2E Playwright fixtures
```

> **Alternative Note:** During Phase 1, `apps/web` + `packages/*` can be initialized cleanly so shared TypeScript packages work immediately without circular dependencies, and `apps/worker` can run locally alongside `apps/web` or as a separate container in production.

---

## 4. Storage Strategy (Cloudflare R2)

All objects live in a **private Cloudflare R2 bucket** (`helpmytask-media` / environment-scoped). Public bucket listing and public URLs are disabled.

### Object Key Naming Convention

Every key is partitioned by `workspaceId` and entity ID for clean auditability and cascade deletion:

| Asset Type | R2 Key Pattern | Lifecycle / Retention |
| :--- | :--- | :--- |
| Original PDF | `workspaces/{workspaceId}/documents/{documentId}/original/{sha256}.pdf` | Retained until document/workspace deleted |
| Rendered Page Image | `workspaces/{workspaceId}/documents/{documentId}/pages/page-{pageNumber}.webp` | Retained with document |
| Extracted Figure/Table Crop | `workspaces/{workspaceId}/documents/{documentId}/assets/{assetId}.png` | Retained with document |
| Active Recall Audio | `workspaces/{workspaceId}/recall/{recallSessionId}/recording-{recordingId}.webm` | User-configurable retention + explicit delete |
| Podcast Audio | `workspaces/{workspaceId}/podcasts/{podcastId}/audio-{assetId}.mp3` | Retained with generated asset |
| Visual Scene Clip / Slide | `workspaces/{workspaceId}/visuals/{storyboardId}/scenes/{sceneId}.mp4` | Retained with storyboard |
| Final Visual Learning Video | `workspaces/{workspaceId}/visuals/{storyboardId}/renders/{renderId}.mp4` | Retained with storyboard |
| Exports (PDF / MP3 / Deck) | `workspaces/{workspaceId}/exports/{exportId}/{filename}` | 7-day auto-expiry via cleanup job + R2 lifecycle rule |
| Temp Scratch Artifacts | `tmp/{jobId}/...` | 24-hour TTL via `temporary-file-cleanup` job & R2 rule |

### Upload & Download Mechanics

- **Small & Large PDFs:** Browser requests `/api/documents/upload` (`action: init` -> `sign-part` -> `complete`). Files `> 10 MB` automatically use S3 multipart upload (5–10 MB chunks) directly from browser to R2 via short-lived presigned `UploadPart` URLs (`expiresIn: 600` seconds).
- **Audio Recordings (Active Recall):** Browser records chunks via MediaRecorder (`audio/webm;codecs=opus` or `audio/mp4` fallback for Safari), uploads via presigned PUT URL upon finish (or chunked multipart for long sessions), then calls `/api/active-recall/[id]/finalize-recording`.
- **Downloads & Previews:** API routes verify user membership in the workspace, then mint a short-lived signed `GetObject` URL (`expiresIn: 300` seconds) with `ResponseContentDisposition` for exports.

---

## 5. AI Provider Strategy (Provider-Independent)

All AI calls route through `packages/ai` behind capability interfaces. Model selections are resolved by logical **Task Tier** (`fast-structured`, `deep-reasoning`, `multimodal-ocr`, `embedding`, `video-scene`, `tts-narration`, `stt-verbatim`) via environment/config mapping rather than hardcoded strings.

| Capability | Primary Provider & Verified Model ID | Alternative / Fallback Adapter | Rationale & Verified Notes |
| :--- | :--- | :--- | :--- |
| **Document Understanding & Reasoning** | Google Gemini: `gemini-3.8-flash` (complex reasoning, eval, assignment) & `gemini-3.6-flash` / `gemini-3.1-flash-lite` (chunk enrichment, lightweight JSON) | `gemini-2.5-pro` / `gemini-2.5-flash` or OpenAI/Anthropic adapter | `gemini-3.8-flash` supports 1M token context, context caching, and structured JSON output. |
| **Multimodal OCR Fallback** | Google Gemini (`gemini-3.8-flash` / `gemini-2.5-flash` vision on rendered page images) | Local Tesseract (`eng+ind`) in Worker | Used selectively only for pages flagged as scanned/low-text-density to avoid unnecessary multimodal cost. |
| **Embeddings** | Google `gemini-embedding-2` (configured at `1536` MRL dimensions) | `gemini-embedding-001` | Supports text & multimodal PDF/image embeddings up to 8,192 tokens; `1536` dims works directly with `pgvector` HNSW indexes (max 2,000 dims for `vector`). |
| **Visual Learning Video** | Google `gemini-omni-1.2-flash` (3–15s scene clips + reference image support) | **Narrated Slide + Storyboard Mode** (local SVG/HTML->PNG + TTS + FFmpeg Ken Burns/transitions) | Previous `veo-3.1-*-preview` endpoints were shut down on Gemini Developer API. `gemini-omni-1.2-flash` requires Paid Tier (Tier 1: 8 RPM / 40 RPD). Narrated-slide fallback is explicitly labeled as an alternative, never disguised as AI video. |
| **Text-to-Speech (Podcast & Visuals)** | Google `gemini-3.8-flash-tts` (multi-speaker & single-speaker, `id-ID` + `en-US`) | `gemini-3.8-flash-lite-tts` / ElevenLabs / OpenAI TTS | Native multi-speaker script formatting, 130+ languages including Bahasa Indonesia, emotional & pace tags. |
| **Speech-to-Text (Active Recall)** | Deepgram `nova-3` (multilingual ID/EN, `word_timestamps`, word `confidence`, `diarize`) | Google Cloud STT v2 (`Chirp 3`) or OpenAI Whisper (`faster-whisper`) | Native word-level timestamps & confidence scores at ~$0.0052/min batch; strong ID/EN code-switching. |

---

## 6. UI/UX Design Direction & Design System

### Aesthetic Identity: "Editorial Academic Atelier"

HelpMyTask rejects dark neon/purple AI gradients and cluttered widget walls. The interface feels like a crisp, calm editorial study desk:

- **Color Palette (Semantic Design Tokens):**
  - `--bg-canvas`: `#FAF8F5` (Warm archival paper off-white)
  - `--bg-surface`: `#FFFFFF` (Elevated study cards & reading sheets)
  - `--bg-subtle`: `#F2EFE9` (Muted sidebar / secondary panels)
  - `--text-primary`: `#1C1B19` (Deep charcoal ink, WCAG AAA contrast)
  - `--text-secondary`: `#5C5852` (Warm slate)
  - `--border-subtle`: `#E5E0D8` (Hairline editorial rules)
  - `--accent-primary`: `#1E4D3B` (Deep Forest Academic Green — distinctive single accent)
  - `--accent-hover`: `#163A2C`
  - `--status-warning`: `#B45309` (Amber for timer warnings / low-confidence STT words)
  - `--status-danger`: `#B91C1C` (Crimson for misconceptions / failed jobs)
  - `--status-success`: `#15803D` (Verified grounded concepts)
- **Typography Scale:**
  - **Display / Headings:** `Newsreader` or `Source Serif 4` (editorial academic authority on landing, paper previews, and report headers)
  - **UI / Body:** `Plus Jakarta Sans` or `Inter` (high legibility across Indonesian/English dense study views)
  - **Monospace / Citations / Timers:** `JetBrains Mono` (tabular-nums for countdowns, word timestamps, page estimates, and citation badges like `[Doc 2 · p.14]`)
- **Motion Principles (`motion/react`):**
  - Subtle, functional transitions only (`150ms–240ms`, `ease-out`): card flips, Active Recall reading-to-recording phase transitions, drawer reveals, and progress indicators. Respect `prefers-reduced-motion`.
- **Anti-Patterns Explicitly Prohibited:**
  - No purple/blue glowing AI gradients, no glassmorphic blur soup, no fake decorative charts, no fake testimonials, no hardcoded mock numbers, and no nested cards more than 2 levels deep.

### Application Page Map (17 Views)

1. **Landing Page** (`/`) — Editorial product overview, honest feature walkthrough, sign-in CTA.
2. **Authentication** (`/sign-in`, `/sign-up`, `/reset-password`) — Clean split form via Better Auth.
3. **Dashboard** (`/dashboard`) — Recent workspaces, active background jobs, recent study sessions (real DB state + clear empty states).
4. **Workspace Overview** (`/workspaces/[workspaceId]`) — Combined document context selector, module launcher, shared knowledge summary panel.
5. **Multi-PDF Upload** (`/workspaces/[workspaceId]/upload`) — Drag-and-drop queue, client MIME/size check, multipart progress bars, per-file extraction status.
6. **Document Viewer** (`/workspaces/[workspaceId]/documents/[docId]`) — Side-by-side PDF/page preview + extracted text per page + semantic search + OCR status badges.
7. **AI Generation Selection** (`/workspaces/[workspaceId]/generate`) — Unified context picker (select 1..N documents or page ranges) -> launch any of the 5 modules with cost/time estimate.
8. **Visual Learning Workspace** (`/workspaces/[workspaceId]/visual-learning/[id]`) — Outline editor, scene-by-scene storyboard, clip/slide preview, subtitle & audio track controls, MP4 export.
9. **Podcast Workspace** (`/workspaces/[workspaceId]/podcasts/[id]`) — Format/speaker/language config, editable timestamped dialogue script, persistent audio player, selective regeneration.
10. **Flashcards Workspace** (`/workspaces/[workspaceId]/flashcards/[id]`) — Interactive flip cards, SM-2 spaced repetition confidence rating, manual add/edit/delete, shuffle, source page drawer.
11. **Quiz Workspace** (`/workspaces/[workspaceId]/quizzes/[id]`) — Timed or untimed practice (MCQ, T/F, Short Answer, Essay, Scenario), instant grounded explanations, retake history.
12. **Active Recall Split-Screen** (`/workspaces/[workspaceId]/active-recall/[sessionId]`) — Desktop split-pane / mobile stacked tabs, non-accidental reading countdown, phase transition, explicit mic consent, live waveform & recording controls.
13. **Active Recall Evaluation Report** (`/workspaces/[workspaceId]/active-recall/[sessionId]/report`) — Verbatim transcript with clickable low-confidence words & audio playback, 9-dimension rubric, missed/incorrect concept diff with source page links, "Schedule 2nd Recall" CTA.
14. **Assignment Writer** (`/workspaces/[workspaceId]/assignments/[id]`) — Config panel (double-folio, margins, density, tone, citation style), section outline & paragraph editor, live page-count telemetry bar.
15. **Simulated Handwritten Page Preview** (`/workspaces/[workspaceId]/assignments/[id]/preview`) — Ruled double-folio paper simulation showing estimated line breaks, margins, single/double-sided sheet flow, and Print/PDF export.
16. **Generation History** (`/workspaces/[workspaceId]/history`) — Paginated filterable ledger of all generated assets, versions, job statuses, and cancellation/retry controls.
17. **Settings & Usage** (`/settings`) — Profile, retention policies (audio auto-delete), usage quotas, token/audio/video consumption breakdown, account/data deletion.
