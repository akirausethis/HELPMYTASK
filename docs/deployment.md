# Environment, External Services & Deployment

## 1. Required External Accounts & Services

| Service | Purpose | Notes |
| :--- | :--- | :--- |
| **Neon PostgreSQL** | Primary relational database + `pgvector` HNSW embeddings | Requires Postgres 16+ with `vector` extension enabled |
| **Cloudflare R2** | Private object storage for PDFs, rendered pages, audio, video, exports | Configure bucket CORS for direct browser `PUT` uploads from app origin; configure 24h lifecycle rule on `tmp/` |
| **Inngest** | Durable background workflow orchestration, retries, concurrency, cancellation | Local dev uses `npx inngest-cli@latest dev`; production uses Inngest Cloud |
| **Google AI Studio / Gemini API** | `gemini-3.8-flash` (LLM), `gemini-embedding-2`, `gemini-3.8-flash-tts`, `gemini-omni-1.2-flash` (video) | Paid Tier billing required for `gemini-omni-1.2-flash` video generation and production quotas |
| **Deepgram** | `nova-3` multilingual STT (Indonesian & English) with word-level timestamps & confidence | Optional alternative: Google Cloud STT v2 (`Chirp 3`) or OpenAI Whisper |
| **Web Hosting (Vercel / Node)** | Hosts `apps/web` (Next.js App Router + APIs + Better Auth) | Standard serverless deployment |
| **Media Worker Host (Railway / Fly.io / Cloud Run)** | Hosts `apps/worker` container with **FFmpeg**, isolated PDFium/pdfjs, and Playwright/Chromium or Typst/PDFKit for PDF exports | Required because serverless functions lack FFmpeg binaries and long-running CPU/memory headroom |
| **Upstash Redis** *(recommended for prod)* | Distributed API rate limiting & short-lived cache | In-memory/DB rate limiter fallback available for local dev |

---

## 2. Required Environment Variables (`.env.example` Blueprint)

> Never commit `.env` or `.env.local` files or real secrets.

```env
# App & Auth
NEXT_PUBLIC_APP_URL="http://localhost:3000"
BETTER_AUTH_SECRET="replace-with-32-plus-char-random-secret"
BETTER_AUTH_URL="http://localhost:3000"

# Database (Neon PostgreSQL)
DATABASE_URL="postgresql://user:password@ep-example.region.aws.neon.tech/helpmytask?sslmode=require"
DIRECT_DATABASE_URL="postgresql://user:password@ep-example.region.aws.neon.tech/helpmytask?sslmode=require"

# Cloudflare R2 (Private S3-Compatible Storage)
CLOUDFLARE_ACCOUNT_ID=""
CLOUDFLARE_R2_ACCESS_KEY_ID=""
CLOUDFLARE_R2_SECRET_ACCESS_KEY=""
CLOUDFLARE_R2_BUCKET_NAME="helpmytask-private"

# Inngest
INNGEST_EVENT_KEY=""
INNGEST_SIGNING_KEY=""

# Worker Internal Auth
WORKER_BASE_URL="http://localhost:4001"
WORKER_SHARED_SECRET="replace-with-random-secret"

# AI Providers (Server/Worker Only)
GEMINI_API_KEY=""
AI_MODEL_REASONING="gemini-3.8-flash"
AI_MODEL_FAST="gemini-3.6-flash"
AI_MODEL_EMBEDDING="gemini-embedding-2"
AI_MODEL_TTS="gemini-3.8-flash-tts"
AI_MODEL_VIDEO="gemini-omni-1.2-flash"
DEEPGRAM_API_KEY=""
AI_MODEL_STT="nova-3"

# Optional Rate Limiting (Upstash)
UPSTASH_REDIS_REST_URL=""
UPSTASH_REDIS_REST_TOKEN=""
```

---

## 3. Production Worker Container (`apps/worker/Dockerfile`)

`apps/worker` ships with a production `Dockerfile` based on `node:24-bookworm-slim` with `ffmpeg` installed for audio stitching/normalization and video composition, running as a non-root `worker` user on port `4001`:

```bash
docker build -f apps/worker/Dockerfile -t helpmytask-worker .
docker run -p 4001:4001 --env-file .env helpmytask-worker
```

## 4. Security Headers, Quotas & Scheduled Cleanup

- `apps/web/next.config.ts` applies `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `X-DNS-Prefetch-Control: off`, and `Permissions-Policy: camera=(), geolocation=(), microphone=(self)`.
- `subscriptions` + `usage_records` enforce monthly token, audio-minute, and video-second quotas before queueing jobs (`apps/web/src/lib/quota.ts`).
- `temporary-file-cleanup` Inngest cron (`0 3 * * *`) purges expired `recall_recordings` per user retention settings and deletes stale `tmp/` R2 objects older than 24 hours.
