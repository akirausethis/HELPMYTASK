<div align="center">

# HelpMyTask

### One source of knowledge. Multiple ways to learn. Better understanding.

A source-grounded AI study workspace that turns your course PDFs into podcasts, visual lessons, flashcards, quizzes, spoken active-recall practice, and handwritten double-folio assignment drafts. Every answer is traced back to the exact page it came from.

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?logo=postgresql&logoColor=white)
![Gemini](https://img.shields.io/badge/Google%20Gemini-AI-8E75B2?logo=googlegemini&logoColor=white)
![Tests](https://img.shields.io/badge/tests-41%20passing-2E7D32)

</div>

---

## Why HelpMyTask?

Most AI study tools are a chat box sitting on top of a PDF. HelpMyTask is built around one idea: **analyze your sources once, then study them in five different ways without losing track of where every fact came from.**

- **Source-grounded by design.** Every extracted chunk, flashcard, quiz question, podcast line, and assignment paragraph keeps its source document ID and page number. Citations that point to pages which don't exist are removed automatically.
- **Built for Indonesian & English coursework.** It handles native, scanned, and mixed PDFs, including old scanned textbooks with corrupted text layers.
- **Runs locally with zero cloud setup.** It ships with embedded PostgreSQL (PGlite + `pgvector`), private on-disk storage, and in-process background jobs. Add one Gemini API key and every AI feature works.
- **Honest about AI.** Uploaded documents are treated as untrusted data, page-count estimates are labeled as estimates, transcripts never claim 100% accuracy, and fallback outputs are clearly labeled.

---

## The Five Study Studios

| Studio | What it does |
| :--- | :--- |
| 🎙️ **Active Recall** | Read selected pages under a countdown. The material then locks, you explain the concepts aloud (with explicit mic consent), and you get a verbatim transcript plus a 9-dimension, evidence-based evaluation linked to page references. |
| ✍️ **Assignment Writer (Double Folio)** | Generates a structured academic draft from your PDFs, with a configurable handwritten page estimator (paper size, margins, handwriting size, line spacing, density), a simulated ruled-folio preview, and PDF export. It never pads text or invents citations. |
| 🗂️ **Flashcards & Quizzes** | SM-2 spaced-repetition decks plus multiple-choice, true/false, short-answer, and essay quizzes. Everything is editable, de-duplicated, and tied to source pages. |
| 🎧 **AI Podcast** | Solo tutor, two-host, teacher–student, or deep-dive formats. You get an editable script first, then multi-voice Gemini TTS audio that you can regenerate without re-analyzing the PDFs. |
| 🎬 **AI Visual Learning** | A learning outline and scene-by-scene storyboard with narration, on-screen text, and citations, rendered as AI video clips or as a clearly labeled **Narrated Slide Alternative** with subtitles. |

All five studios read from one **Shared Knowledge Engine**: page-cited summaries, topics, definitions, terminology, processes, and key facts, synthesized once per document set and cached.

---

## Quick Start (Local, Zero-Config)

**Requirements:** Node.js 24 (tested on 24.14) and npm 11+.

```bash
git clone https://github.com/akirausethis/HELPMYTASK.git
cd HELPMYTASK
npm install
```

Create `apps/web/.env.local` with your Gemini key, which you can get free from [Google AI Studio](https://aistudio.google.com/apikey):

```bash
GEMINI_API_KEY="your-gemini-api-key"
```

Start the app:

```bash
npm run dev
```

Open **http://localhost:3000**, create an account, make a workspace, and upload a PDF.

> [!NOTE]
> No database, object storage, or job queue setup is needed for local use. On first boot the app creates an embedded PostgreSQL database (with all migrations and `pgvector`) under `.data/pglite`, stores files privately under `.data/storage`, and generates a persistent dev auth secret. The whole `.data/` folder is git-ignored.

> [!TIP]
> Without `GEMINI_API_KEY`, you can still sign up, manage workspaces, upload PDFs, view extracted pages, search your materials, write flashcards manually, and export assignment PDFs. AI generation features show a clear "add your key" message instead of failing silently.

---

## How a PDF Becomes Knowledge

```mermaid
flowchart LR
    A["Upload PDFs"] --> B["Validate & store privately"]
    B --> C["Extract text + render page previews"]
    C --> D{"Text layer quality check"}
    D -- clean --> F["Normalize & chunk with page refs"]
    D -- "scanned / corrupted" --> E["Parallel batched Gemini OCR"]
    E --> F
    F --> G[("PostgreSQL + pgvector")]
    G --> H["Shared Knowledge Engine"]
    H --> I["Active Recall"]
    H --> J["Assignment Writer"]
    H --> K["Flashcards & Quizzes"]
    H --> L["AI Podcast"]
    H --> M["AI Visual Learning"]
```

**What makes the pipeline robust:**

- **Corrupted text-layer detection.** Many scanned textbooks carry a hidden OCR layer full of glyph soup, such as Hanzi or Cyrillic look-alikes mixed into Latin words. Each page is scored for text quality. Bad pages are discarded and re-read from the page image instead of polluting your study material.
- **Fast batched OCR.** Scanned pages are sliced into multi-page PDF batches and transcribed in parallel. Text appears in the Document Viewer page by page while OCR is still running.
- **Ready as soon as it's useful.** Documents become selectable right after chunking, and semantic embeddings are filled in afterwards in the background.
- **Self-healing.** If an AI studio receives a document with missing or corrupted text, the document is re-extracted automatically before generating.

---

## Resilient AI Layer

Free-tier and high-demand conditions are normal, so the Gemini integration is built to handle them:

- A **model fallback ladder** across available Gemini models (e.g. `3.8-flash → 3.7-flash → 3.6-flash → 3.5-flash → flash-lite`) and TTS models.
- **Per-request timeouts**, so jobs never hang silently.
- **Short backoff** for transient `503 high demand` and network errors.
- **Per-minute rate limits** wait out the `retryDelay`. **Daily quota** exhaustion switches models immediately.
- An automatic **JSON-mode retry** when a model rejects a structured-output schema as too complex.
- All AI output is **validated with Zod**, with one bounded repair pass.
- **Clear failure messages with a Retry button** in every studio.

---

## Architecture

```mermaid
flowchart TB
    subgraph Browser
        UI["Next.js App Router UI<br/>React 19 · Tailwind · TanStack Query"]
    end
    subgraph Server["Next.js Server"]
        API["Domain API routes<br/>Zod-validated · ownership-checked"]
        AUTH["Better Auth"]
        JOBS["Local job runner<br/>or Inngest"]
    end
    subgraph Data
        DB[("PostgreSQL + pgvector<br/>PGlite locally · Neon in prod")]
        FS[("Private storage<br/>local disk · Cloudflare R2")]
    end
    AI[["Google Gemini<br/>LLM · OCR · Embeddings · TTS"]]
    UI --> API
    API --> AUTH
    API --> JOBS
    API --> DB
    API --> FS
    JOBS --> AI
    JOBS --> DB
    JOBS --> FS
```

### Monorepo layout

```text
HELPMYTASK/
├── apps/
│   ├── web/        # Next.js 16 app: UI, API routes, auth, local job runners, Inngest functions
│   └── worker/     # Optional isolated Node worker: PDF extraction, OCR, FFmpeg media, PDF export
├── packages/
│   ├── core/       # Zod schemas, errors, env, SM-2, page estimator, chunking, text-quality checks
│   ├── db/         # Drizzle schema (36 tables), migrations, PGlite / Neon connection
│   ├── storage/    # Cloudflare R2 + local private storage with HMAC-signed URLs
│   └── ai/         # Provider-independent AI adapters, 9 versioned prompt modules, resilience layer
├── docs/           # Architecture, schema, pipeline, prompts, security, deployment, roadmap
└── tests/          # Vitest suites (unit, integration, real PDF fixtures)
```

### Tech stack

| Layer | Technology |
| :--- | :--- |
| Frontend | Next.js 16 (App Router), React 19, strict TypeScript, Tailwind CSS v4, Motion, Zustand, TanStack Query, React Hook Form, Zod |
| Database | PostgreSQL + `pgvector` via Drizzle ORM: **PGlite** (embedded) locally, **Neon** in production |
| Auth | Better Auth (email & password, Drizzle adapter) |
| Storage | Private local disk with signed URLs, or **Cloudflare R2** (presigned & multipart uploads) |
| Background jobs | In-process local runners, or **Inngest** for durable production workflows |
| PDF processing | `pdfjs-dist` + `@napi-rs/canvas` (text + page rendering, JBIG2/JPEG2000), `pdf-lib` (slicing & export) |
| AI | Google Gemini via `@google/genai`: structured generation, OCR, embeddings, TTS; Deepgram STT optional |

---

## Configuration

Everything except `GEMINI_API_KEY` is optional. Each service switches on automatically when its variables are present. See [`.env.example`](.env.example) for the full list.

| Variable(s) | Purpose | Default when unset |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | All AI features: OCR, knowledge synthesis, generation, embeddings, TTS, transcription | AI features disabled with a clear message |
| `DATABASE_URL` | Neon / any PostgreSQL with `pgvector` | Embedded PGlite in `.data/pglite` |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | Auth session signing | Auto-generated persistent dev secret |
| `CLOUDFLARE_*` (4 vars) | Private R2 object storage | Local private storage in `.data/storage` |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Durable background workflows | In-process local job runners |
| `DEEPGRAM_API_KEY` | Word-timestamped speech-to-text for Active Recall | Gemini audio transcription |
| `WORKER_BASE_URL`, `WORKER_SHARED_SECRET` | Optional isolated media worker | In-process PDF export & slide rendering |
| `AI_MODEL_*` | Override model IDs per task tier | Built-in model routing |
| `UPSTASH_REDIS_REST_*` | Distributed rate limiting | In-memory rate limiter |

> [!IMPORTANT]
> Never commit real keys. `.env` and `.env.*` (except `.env.example`) are git-ignored.

---

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start the web app at `http://localhost:3000` |
| `npm run dev:worker` | Start the optional isolated media/PDF worker |
| `npm test` | Run the Vitest suite |
| `npm run typecheck` | Strict TypeScript check across all workspaces |
| `npm run lint` | ESLint for the web app |
| `npm run build` | Production build |
| `npm run db:generate` / `npm run db:migrate` | Drizzle migrations (for an external PostgreSQL / Neon) |

---

## Security & Privacy

- Every API route and background job checks workspace ownership and role.
- Files live in private storage and are only reachable through short-lived, signed URLs.
- Provider API keys stay on the server and are never exposed to the browser.
- PDFs, OCR output, and transcripts are treated as untrusted input, and prompt-injection delimiters are escaped.
- Audio recording requires explicit microphone permission and user action, with configurable audio retention.
- Uploads are validated by type, size, and `%PDF-` header, and rate limits apply to sensitive endpoints.

More detail in [docs/security.md](docs/security.md).

---

## Known Limitations

- **Free-tier Gemini quotas.** Daily request caps and occasional `503 high demand` periods can slow down OCR of large scanned books or delay generation. The app retries and switches models automatically. If every model is exhausted, it tells you so and lets you retry.
- **AI video.** Gemini video generation is generally not available on the free tier. Visual Learning then produces a labeled **Narrated Slide Alternative** (slides + narration audio + subtitles). Composing a single MP4 requires FFmpeg in the media worker.
- **Page counts are estimates.** Handwritten page estimates depend on your configured handwriting and paper settings and are not a guarantee.
- **Transcription is never 100% accurate.** Low-confidence words are flagged for you to review and correct.

---

## Documentation

| Document | Scope |
| :--- | :--- |
| [docs/architecture.md](docs/architecture.md) | System architecture, module topology, storage, AI provider abstraction, design system |
| [docs/database-schema.md](docs/database-schema.md) | PostgreSQL + `pgvector` ERD, 36 tables, indexes, cascades, ownership |
| [docs/document-processing.md](docs/document-processing.md) | PDF ingestion, OCR, chunking, embeddings, Shared Knowledge Engine |
| [docs/ai-prompt-system.md](docs/ai-prompt-system.md) | Versioned prompt modules, Zod validation, prompt-injection defense |
| [docs/active-recall.md](docs/active-recall.md) | Split-screen study UX, recording consent, transcription, evaluation |
| [docs/assignment-writer.md](docs/assignment-writer.md) | Double-folio planning, page estimation engine, preview & export |
| [docs/media-generation.md](docs/media-generation.md) | Podcast & Visual Learning pipelines, TTS, video, narrated-slide fallback |
| [docs/security.md](docs/security.md) | Auth, tenant isolation, signed URLs, parser isolation, rate limits, privacy |
| [docs/deployment.md](docs/deployment.md) | Environment variables, external accounts, production topology |
| [docs/roadmap.md](docs/roadmap.md) | Phased delivery plan, risk register, cost model |

---

<div align="center">

Built for students who want to <b>understand</b> their material, not just summarize it.

</div>
