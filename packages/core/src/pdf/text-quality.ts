/**
 * Heuristics for detecting corrupted / garbage PDF text layers.
 *
 * Many scanned Indonesian textbooks ship with a hidden OCR text layer produced
 * by low-quality scanner software. That layer often contains CJK glyphs
 * (Hanzi/Kana), Cyrillic look-alikes, and box-drawing symbols mixed into Latin
 * words (e.g. "Pe」sekuЯan Hukum"). Treating that layer as trustworthy
 * "native text" poisons every downstream AI feature, so we score it and route
 * low-quality pages to real OCR instead.
 */

export interface TextQualityAssessment {
  totalChars: number;
  cjkChars: number;
  unexpectedChars: number;
  /** 0..1 — share of characters that look like normal Latin academic text */
  score: number;
  isGarbled: boolean;
}

function isCjkCodePoint(cp: number): boolean {
  return (
    (cp >= 0x2e80 && cp <= 0x9fff) || // CJK radicals, Kana, Hanzi
    (cp >= 0xac00 && cp <= 0xd7af) || // Hangul
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK compatibility ideographs
    (cp >= 0xff00 && cp <= 0xffef) || // Fullwidth forms
    (cp >= 0x3000 && cp <= 0x303f) // CJK punctuation (「」etc.)
  );
}

const EXPECTED_PUNCTUATION = new Set(
  Array.from(".,;:!?'\"()[]{}-–—/\\%&*+=@#<>…“”‘’«»°§_|~^`$€£•·")
);

function isExpectedLatinChar(ch: string, cp: number): boolean {
  if (
    (cp >= 0x30 && cp <= 0x39) || // 0-9
    (cp >= 0x41 && cp <= 0x5a) || // A-Z
    (cp >= 0x61 && cp <= 0x7a) // a-z
  ) {
    return true;
  }
  if (cp >= 0x00c0 && cp <= 0x024f) return true; // Latin-1 / Latin Extended
  if (cp >= 0x2010 && cp <= 0x2027) return true; // dashes, quotes, bullets
  return EXPECTED_PUNCTUATION.has(ch);
}

export function assessTextQuality(
  text: string,
  options: { expectCjk?: boolean } = {}
): TextQualityAssessment {
  const chars = Array.from(text.replace(/\s+/g, ""));
  if (chars.length === 0) {
    return {
      totalChars: 0,
      cjkChars: 0,
      unexpectedChars: 0,
      score: 0,
      isGarbled: false,
    };
  }

  let cjkChars = 0;
  let unexpectedChars = 0;
  for (const ch of chars) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isCjkCodePoint(cp)) {
      cjkChars += 1;
      continue;
    }
    if (!isExpectedLatinChar(ch, cp)) {
      unexpectedChars += 1;
    }
  }

  const badChars = (options.expectCjk ? 0 : cjkChars) + unexpectedChars;
  const score = 1 - badChars / chars.length;

  // Clean Indonesian/English academic text scores ~1.0 with zero CJK glyphs.
  // Even a handful of stray Hanzi inside Latin prose is a strong corruption signal.
  const isGarbled =
    chars.length >= 40 &&
    ((!options.expectCjk && cjkChars >= 4) || score < 0.985);

  return {
    totalChars: chars.length,
    cjkChars,
    unexpectedChars,
    score,
    isGarbled,
  };
}

/**
 * Best-effort cleanup used only when OCR is unavailable: strips CJK glyphs and
 * stray symbols from a corrupted Latin text layer so downstream prompts are
 * not polluted. Never invents replacement text.
 */
export function stripCorruptedGlyphs(text: string): string {
  let out = "";
  for (const ch of Array.from(text)) {
    const cp = ch.codePointAt(0) ?? 0;
    if (/\s/.test(ch)) {
      out += ch;
      continue;
    }
    if (isCjkCodePoint(cp)) {
      out += " ";
      continue;
    }
    out += isExpectedLatinChar(ch, cp) ? ch : " ";
  }
  return out
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .trim();
}
