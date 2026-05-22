import { normalize, phoneticKey } from "./normalize";

export type WordKind = "word" | "direction";

export type Word = {
  text: string;
  normalized: string;
  phoneticKey: string;
  index: number;
  /**
   * "direction" = inline stage cue like [pause] or [look at camera] that
   * the reader isn't expected to say aloud. Rendered differently and
   * naturally gap-skipped by the alignment (empty normalized form makes
   * matching impossible; gap-script is cheaper than mismatch).
   */
  kind: WordKind;
  /**
   * True if this token's original text ends with sentence-final
   * punctuation. Used to cap the predicted-cursor lookahead so scroll
   * doesn't overshoot at natural pauses between sentences.
   */
  endsSentence: boolean;
};

const TOKEN_PATTERN = /\[[^\]]+\]|\S+/g;
const SENTENCE_END = /[.!?]["')\]]?$/;

/**
 * Splits a script into Word tokens. Bracketed cues like [pause] are
 * captured as single direction tokens (preserving the brackets in the
 * text for rendering); other whitespace-separated chunks become
 * regular word tokens. Pure-punctuation chunks that have no
 * alphanumeric content are dropped so they don't take up an index.
 */
export function tokenize(script: string): Word[] {
  const matches = script.match(TOKEN_PATTERN) ?? [];
  const result: Word[] = [];
  for (const text of matches) {
    const isDirection = text.startsWith("[") && text.endsWith("]");
    const normalized = isDirection ? "" : normalize(text);
    if (!isDirection && !normalized) continue;
    result.push({
      text,
      normalized,
      phoneticKey: isDirection ? "" : phoneticKey(text),
      index: result.length,
      kind: isDirection ? "direction" : "word",
      endsSentence: !isDirection && SENTENCE_END.test(text),
    });
  }
  return result;
}
