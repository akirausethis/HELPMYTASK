# Security, Privacy, and Abuse Controls

## 1. Threat Model & Core Boundaries

HelpMyTask processes untrusted user-uploaded PDFs, audio recordings, and AI-generated outputs. Every boundary enforces defense-in-depth:

1. **Tenant & Resource Ownership Isolation:**
   - Every API route resolves `session = await auth.api.getSession({ headers })`.
   - Every workspace query verifies membership in `workspace_members` (`user_id = session.user.id`).
   - Background Inngest jobs receive `(userId, workspaceId, resourceId)` and re-verify ownership in PostgreSQL before reading R2 objects or writing results.
2. **Untrusted Content & Prompt Injection Defense:**
   - PDF text, OCR results, filenames, and voice transcripts are strictly delimited inside XML data blocks (`<untrusted_source_context>`, `<student_transcript>`) and sanitized for control sequences.
   - Uploaded documents can never execute code, trigger webhooks, or override system instructions.
   - AI outputs are schema-validated via Zod and verified for citation integrity before storage or rendering.
3. **PDF Parser & Worker Isolation:**
   - Malformed PDFs (zip/object bombs, recursive streams, JavaScript actions) are parsed inside an isolated **Worker process/container** with strict memory limits (`--max-old-space-size`), per-page execution timeouts, and non-root OS privileges—never inside the main Next.js web runtime.
   - Magic-byte verification (`%PDF-`) and strict file size caps run before parsing.
4. **Private Storage & Signed URLs:**
   - R2 bucket is strictly private; zero public ACLs.
   - Presigned upload URLs are scoped to exact `key`, `Content-Type`, and short expiration (`600s`).
   - Signed download/preview URLs expire in `300s` and use `Content-Disposition: attachment` for downloadable exports.
   - Audio recordings and PDFs are streamed/rendered in sandboxed viewers without `dangerouslySetInnerHTML`.
5. **Secrets & Provider Key Hygiene:**
   - All provider keys (`GEMINI_API_KEY`, `DEEPGRAM_API_KEY`, `CLOUDFLARE_R2_SECRET_ACCESS_KEY`, `BETTER_AUTH_SECRET`, `INNGEST_SIGNING_KEY`) exist exclusively on server/worker environments.
   - Zero `NEXT_PUBLIC_*` secret exposure.
   - Worker-to-Next.js internal callbacks use HMAC/Bearer service authentication (`WORKER_SHARED_SECRET`).
6. **Rate Limiting & Upload Abuse Protection:**
   - Sliding-window rate limiting (Upstash Redis or PostgreSQL/Neon fallback in dev) on auth endpoints, `/api/documents/upload`, AI generation endpoints, and `/api/exports`.
   - Plan-level quotas enforced via `subscriptions` + `usage_records` before queuing jobs (preventing runaway video/TTS/LLM bills).
7. **Audio Consent, Retention & Data Deletion:**
   - Active Recall displays explicit disclosure before requesting `getUserMedia`: explaining microphone access, private R2 storage, STT/LLM processing, and retention controls.
   - Users can configure `retention_days_audio` (e.g., 7, 30, 90 days, or keep until deleted), delete individual recordings immediately, or delete an entire workspace/account (triggering synchronous DB cascade + async R2 prefix deletion job).
