# Media Generation Architecture (AI Visual Learning & AI Podcast)

## 1. Design Goals

- **Asynchronous & Retryable:** Both Visual Learning and Podcast generation run exclusively as durable Inngest workflows backed by the dedicated **Media Worker** (with FFmpeg) and R2 storage.
- **Script/Storyboard First, Render Second:** Users inspect, edit, and approve structured scripts and storyboards *before* incurring expensive TTS or video rendering costs.
- **Honest Graceful Degradation:** If AI video generation quota/availability fails or is disabled by user cost preference, Visual Learning offers an explicit **Narrated Slide + Storyboard Alternative** clearly badged as `Narrated Slide Lesson (Alternative)`—never mislabeled as an AI-generated video.

---

## 2. AI Visual Learning Pipeline

### Settings
- `targetDurationSec` (e.g., 60s, 120s, 180s), `language` (`id` | `en`), `audienceLevel`, `visualStyle` (`editorial_diagram` | `clean_whiteboard` | `scientific_illustration` | `minimal_motion`), `explanationDepth`, `narrationStyle`, `aspectRatio` (`16:9` | `9:16` | `1:1`), `subtitleEnabled`.

### Workflow Stages
1. **`visual-storyboard` (Inngest + `gemini-3.8-flash`):**
   - Generates logical learning outline + consistent `characterBible` / visual style sheet + ordered `visual_scenes` (each 5–12 seconds).
   - Enforces Visual Learning Master Prompt rules: source-grounded only, logical order, clear conceptual metaphors, zero fabricated diagrams/statistics/formulas, concise readable `onScreenText`, and explicit `sourceCitations`.
2. **User Review & Cost Estimate Gate:**
   - Displays scene-by-scene storyboard, narration, and estimated video/TTS cost before triggering rendering.
3. **`visual-scene-generation` (Concurrency-Limited Fan-Out):**
   - Concurrency capped (e.g., `concurrency: 2` per workspace, respecting Tier RPM/RPD limits for `gemini-omni-1.2-flash`).
   - **Mode A (`ai_video`):** Calls `VideoProvider` (`gemini-omni-1.2-flash`) scene-by-scene (3–15s clips) passing consistent style descriptors and reference frame/style prompts.
   - **Mode B (`narrated_slides_fallback`):** Renders high-resolution editorial SVG/HTML slide frames (clean typography, conceptual layout, source citation footer) to PNG in the Media Worker.
   - **Scene Narration TTS:** Calls `TtsProvider` (`gemini-3.8-flash-tts`) per scene to obtain exact audio duration and `.wav`/`.mp3` segment in R2.
4. **`visual-video-rendering` (Dedicated FFmpeg Worker):**
   - Downloads scene clips/slides + TTS audio segments from R2.
   - Generates `.srt` / `.vtt` subtitle file synced to actual TTS segment durations.
   - Uses FFmpeg to normalize frame rate/resolution, apply subtle Ken Burns motion (for slide mode) and crossfade transitions, mux narration audio (ducking any ambient track if enabled), and burn/attach subtitles.
   - Uploads final `.mp4` and `.srt` to R2 (`visual_video_assets`) and cleans temporary worker files.

---

## 3. AI Podcast Pipeline

### Supported Formats
- `solo_tutor` (1 speaker)
- `two_host` (2 co-hosts)
- `teacher_student` (2 speakers: mentor + curious learner)
- `academic_discussion` (2–3 speakers)
- `quick_revision` (concise exam recap)
- `deep_dive` (comprehensive conceptual exploration)

### Settings
- `language` (`id` | `en`), `targetDurationMin`, `speakerCount`, `speakingStyle`, `explanationDepth`, `audienceLevel`, `speakingSpeed` (`0.85x`–`1.25x`), `includeIntroOutro` (bool), voice assignments per speaker.

### Workflow Stages
1. **`podcast-script-generation` (`gemini-3.8-flash`):**
   - Produces structured `podcast_scripts.segments_json` with section headers, estimated timestamps, speaker turns, `isIllustrativeExample` flag (distinguishing sourced facts from analogies), and `sourceCitations`.
   - Enforces Podcast Master Prompt rules: natural conversational transitions, zero fake author quotes, zero fabricated trivia, no empty filler repetition.
2. **Script Editing Without Re-Analysis:**
   - Users can edit any dialogue turn, adjust speaker assignments, or regenerate a single section directly on the saved script (`version` increments) without re-running document analysis.
3. **`podcast-audio-generation` (TTS + FFmpeg Stitching):**
   - Sends speaker turns / dialogue blocks to `TtsProvider` (`gemini-3.8-flash-tts`, native multi-speaker dialogue + Indonesian/English voices).
   - For long scripts exceeding single-call output bounds, chunks by section cleanly and stitches segments with subtle room-tone transitions (`~250ms` pause between sections) and loudness normalization (`loudnorm` EBU R128) via FFmpeg in the Media Worker.
   - Stores `.mp3` asset in R2 (`podcast_audio_assets`) linked to `script_version`.
