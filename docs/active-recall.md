# Active Recall Module Specification

## 1. Purpose & Differentiation

Active Recall is HelpMyTask's core learning differentiator. Instead of passive reading, students study selected pages under a timed schedule, close/lock the material, explain what they remember verbally, inspect a verbatim word-level transcript, and receive an evidence-based evaluation grounded strictly in the uploaded PDFs.

---

## 2. End-to-End State Machine

```mermaid
stateDiagram-v2
    [*] --> planned: Configure docs, pages, timers, language
    planned --> reading: Start Study Session
    reading --> recall_ready: Reading countdown hits 00:00 (or user advances after warning)
    recall_ready --> recording: Explicit Mic Consent + Start Recording
    recording --> recording: Pause / Resume
    recording --> uploaded: Finish -> Presigned R2 Upload
    uploaded --> transcribing: Inngest job recall-transcription
    transcribing --> evaluating: Inngest job recall-evaluation (or user edits transcript first)
    evaluating --> completed: Report generated + 2nd recall suggested
    completed --> recall_ready: Start 2nd Recall Attempt
```

---

## 3. Split-Screen Study & Recording UX

### Preparation Phase
- Select 1+ documents and optional page ranges or topics from `SharedKnowledge`.
- Configure `readingDurationSec` (e.g., 5–60 min), `recallDurationSec` (e.g., 2–20 min), language (`id` | `en`), and `hideMaterialDuringRecall` (default `true`).

### Reading Phase
- **Desktop:** Split-screen layout — Left panel: interactive Document Viewer (page navigation, zoom, search); Right panel: session checklist, live `tabular-nums` countdown, and topic targets.
- **Mobile / Narrow Screens:** Sticky compact timer header + segmented tab switcher (`Reading Material` | `Session Guide`) so small viewports remain completely usable.
- **Safety Controls:**
  - `beforeunload` confirmation and lock toggle prevent accidental timer reset or navigation loss.
  - Session timestamps (`reading_started_at`, `reading_ends_at`) persist in PostgreSQL so page reloads resume accurately from server time.
  - Visual & subtle audio/aria-live alerts fire at `2:00` and `0:30` remaining.

### Recall & Recording Phase
- At `00:00`, material panel locks/hides (when `hideMaterialDuringRecall` is enabled).
- **Explicit Consent Gate:** Browser displays clear disclosure of microphone access, R2 audio storage, retention setting, and AI processing. Microphone stream (`navigator.mediaDevices.getUserMedia({ audio: true })`) is requested **only after** the student clicks **"Grant Microphone & Start Recall"**.
- Controls: Start, Pause, Resume, Finish Early, live audio level meter, and elapsed/remaining recall timer.

---

## 4. Verbatim Transcription Pipeline (`recall-transcription`)

1. Audio (`audio/webm` / `audio/mp4`) is uploaded directly to private R2 (`recall_recordings`).
2. Inngest triggers `recall-transcription` via the STT provider (**Deepgram `nova-3`**, multilingual `id`/`en`, `smart_format=true`, `punctuate=true`, `filler_words=true` / verbatim mode, word-level timestamps).
3. System stores:
   - `transcripts.verbatim_text` (immutable original STT text)
   - `transcript_words` rows: `word_index`, `word`, `punctuated_word`, `start_ms`, `end_ms`, `confidence`, `is_filler`, `is_low_confidence` (`confidence < 0.72`).
4. **Honesty & Accuracy Rules:**
   - UI highlights low-confidence words in amber with click-to-play audio timestamp (`start_ms`) and inline correction (`edited_text` / `user_edited_word`) while preserving `verbatim_text`.
   - UI explicitly discloses that automated transcription may contain errors and never claims 100% accuracy.
   - Missing or silent segments are never fabricated.

---

## 5. Evidence-Based Evaluation Engine (`recall-evaluation`)

Evaluation compares the student's transcript (using `edited_text ?? verbatim_text`) against the **exact selected pages/chunks** and `SharedKnowledge`.

### 9 Evaluation Dimensions (0–100 scale per dimension + weighted overall score)
1. **Conceptual Accuracy** — Correctness of core claims vs. source text.
2. **Topic Coverage** — Proportion of selected key concepts addressed.
3. **Missing Concepts** — Important topics/facts from selected pages omitted.
4. **Misconceptions** — Contradictions or inverted relationships relative to source.
5. **Explanation Clarity** — Coherence of explanation for a listener.
6. **Logical Structure** — Ordering of prerequisites, causes, and effects.
7. **Terminology Accuracy** — Accurate use of domain terms (`terminologyAndNames`).
8. **Concept Relationships** — Explaining *how* and *why* concepts connect.
9. **Unsupported Statements** — Claims made by the student not found in the selected source material (distinguishing harmless general examples from ungrounded factual assertions).

### Fairness Invariants
- **Length Neutrality:** Verbosity or filler repetition does not inflate scores; concise, accurate explanations score high.
- **Paraphrase Recognition:** Semantically equivalent explanations in everyday Indonesian or English are credited even when wording differs from textbook prose.
- **Evidence Binding:** Every feedback item links both a **transcript excerpt** (with `start_ms` timestamp) and a **source reference** (`documentId`, `pageNumber`).

### Detailed Report & Second Recall Loop
- Displays overall score, 9-dimension breakdown, green/amber/red concept matrix, clickable audio-synced evidence, and a tailored **"Second Recall Focus Plan"** pre-selecting only the missed/misconceived topics and pages for attempt #2 (`parent_recall_session_id`).
