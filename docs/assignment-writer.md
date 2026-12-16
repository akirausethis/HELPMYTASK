# Assignment Writer — Double Folio Specification

## 1. Purpose & Academic Integrity Contract

The Assignment Writer helps students plan and draft structured academic assignments grounded in their uploaded PDFs, with realistic **handwritten page estimation** (especially for Indonesian university *kertas folio bergaris / double folio* handwritten assignments).

- **Honest Estimation:** Page counts are explicitly presented as **configurable estimates**, never guarantees, because actual handwriting varies per student.
- **No Fluff / No Fabrication:** The generator will **never** pad paragraphs with repetitive filler to hit a minimum page count, and will **never** invent bibliographic references, page numbers, or author quotes. If source documents lack sufficient material to reach `min_pages`, the UI surfaces the exact content gap and suggests additional source pages/topics to cover.

---

## 2. Configurable Assignment Parameters

| Category | Options |
| :--- | :--- |
| **Sources & Identity** | Title, language (`id` \| `en`), selected workspace documents & page ranges |
| **Page Targets** | `minPages` (e.g., 2.0), `maxPages` (e.g., 4.0) |
| **Paper & Folio Layout** | `double_folio` (folded 4-page A3/F4 spread), `folio_f4` (215×330mm), `a4` (210×297mm); `single_sided` vs `double_sided` |
| **Margins & Spacing** | Top/Bottom/Left/Right margins (cm), `lineSpacing` (`tight` \| `normal` \| `wide`) |
| **Handwriting Calibration** | `handwritingSize` (`small` \| `medium` \| `large`), `writingDensity` (`compact` \| `balanced` \| `spacious`), plus optional custom `wordsPerLine` override |
| **Academic & Citation Controls** | `academicTone` (`formal` \| `analytical` \| `explanatory`), `explanationDepth`, `requiredSections` (e.g. Introduction, Theory, Analysis, Conclusion), `citationStyle` (`apa` \| `ieee` \| `chicago` \| `inline_page`), `lecturerRequirements` |

---

## 3. Handwritten Page Estimation Engine (`packages/core/page-estimator.ts`)

The page estimation engine is **100% deterministic** on the draft text so every user edit updates telemetry instantaneously on both client and server without calling an LLM.

### Formula Model

1. **Base Physical Printable Lines per Page (`linesPerPage`):**
   - Derived from paper height minus top/bottom margins divided by ruled line pitch (e.g., standard F4 folio ~330mm height, 25mm top + 20mm bottom margins, ~8mm ruling -> ~35 physical lines), adjusted by `lineSpacing` (`tight`: 1.0x, `normal`: 0.9x, `wide` / skip-a-line: 0.5x).
2. **Effective Words per Handwritten Line (`wordsPerLine`):**
   - Calibrated by paper printable width (minus left/right margins), `handwritingSize` (`small`: ~10.5 wpl, `medium`: ~8.5 wpl, `large`: ~6.5 wpl on F4 width), and `writingDensity` multiplier (`compact`: 1.12, `balanced`: 1.0, `spacious`: 0.85).
3. **Structural Overhead (`lineCost` per block):**
   - Document title & header block: `+4 lines`
   - Section heading: `+2 lines`
   - Paragraph break indentation / spacing: `+0.5 lines`
   - Bibliography / Reference entry: `ceil(chars / charsPerLine) + 0.5 lines`
   - Each body paragraph: `ceil(wordCount / wordsPerLine)` lines (using token length adjustment for Indonesian/English average word lengths).
4. **Outputs Computed:**
   - `estimatedWordsPerPage`
   - `totalWordCount`
   - `estimatedPages` (to 1 decimal place, plus physical sheets needed for `double_folio` / `double_sided`)
   - `remainingWordsNeeded` (to reach `minPages`, or excess above `maxPages`)

---

## 4. Interactive Workspace & Simulated Paper Preview

### Editor Actions
- Inline paragraph editing with real-time page telemetry bar (`Current: 3.2 pages | Target: 3.0–4.0 pages | ~185 words/page`).
- Section-level AI actions (always source-grounded):
  - **Expand explanation** (adds deeper source-backed elaboration, examples, or sub-steps from selected documents).
  - **Shorten / Tighten** (condenses without losing cited facts).
  - **Regenerate section** (with optional user guidance).
  - **Reorder sections** (drag/move up-down) & **Add/Edit verified references**.
- Full revision snapshots stored in `assignment_revisions` for undo/comparison.

### Simulated Handwritten Paper Preview & Export
- Renders lined folio sheets matching selected paper aspect ratio, margins, double-folio fold/margin guides, and single/double-sided page numbers (`Halaman 1 / 4`, etc.).
- Exports via Worker (`export-generation` job) to clean **PDF** (printable reference draft + citation appendix) or browser print stylesheet (`@media print`).
