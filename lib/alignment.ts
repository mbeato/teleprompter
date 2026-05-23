import type { Word } from "./tokenize";

/**
 * Pre-keyed transcript token. The engine pre-computes normalized and
 * phoneticKey so alignment can stay pure and hot-path cheap.
 */
export type TranscriptToken = {
  normalized: string;
  phoneticKey: string;
};

export type AlignOptions = {
  /** How far past prevCursor we look in the script. */
  windowSize: number;
  /** confidence = score / (matchCount × MATCH); must reach this to advance. */
  threshold: number;
  /** Lower bound on exact + phonetic matches in the chosen alignment. */
  minMatchedWords: number;
  /** Penalty for advancing the script without a transcript match (user skipped). */
  gapScript: number;
  /** Penalty for advancing the transcript without a script match (ad-lib). */
  gapTranscript: number;
  /**
   * Per-cell penalty subtracted from the score when comparing candidates.
   * Biases the search toward cells closer to prevCursor and stops
   * coincidental matches further down the script from outscoring real
   * matches near the read position.
   */
  positionalBias: number;
};

export const DEFAULT_OPTIONS: AlignOptions = {
  // Matches the visible reading surface exactly: VISIBLE_LINES × WORDS_PER_LINE
  // = 4 × 5 = 20 words on screen. The user is by definition reading words that
  // are visible to them, so anything farther than this isn't a candidate match.
  // Tighter window also means coincidental phrase-repeats further down the
  // script never enter the DP grid in the first place.
  windowSize: 20,
  threshold: 0.5,
  minMatchedWords: 2,
  gapScript: -1,
  gapTranscript: -0.5,
  positionalBias: 0.05,
};

export const REENTRY_OPTIONS: AlignOptions = {
  // Same window as default. The reader can only ever be saying words they
  // can see — anything past the visible surface would have to come from
  // memory or a separate reference, which is not the failure mode this app
  // needs to recover from. Re-entry instead loosens the *matching policy*:
  // lower confidence floor, cheaper to skip script words, weaker positional
  // bias — but with a stricter min-matched count so the looser policy can't
  // commit on a coincidental two-word hit.
  windowSize: 20,
  threshold: 0.4,
  minMatchedWords: 3,
  gapScript: -0.5,
  gapTranscript: -0.5,
  positionalBias: 0.02,
};

export type AlignmentResult = {
  /** New cursor position. Always >= prevCursor. */
  cursor: number;
  /** score / (matchCount × MATCH) for the chosen alignment; 0 if none. */
  confidence: number;
  /** Inclusive [first, last] absolute script indices the alignment touched. */
  matchedRange: [number, number] | null;
  /** D-moves whose pair was an exact normalized hit. */
  exactMatches: number;
  /** D-moves whose pair was a phonetic-key hit (not exact). */
  phoneticMatches: number;
};

const MATCH = 2;
const PHONETIC_MATCH = 1.5;
const MISMATCH = -1;

const enum Step {
  Start = 0,
  Diagonal = 1,
  Up = 2,
  Left = 3,
}

/**
 * Local Smith–Waterman over (recent transcript × forward script window).
 * Returns the best alignment, biased toward cells near prevCursor so a
 * coincidental phrase repeat further down the script can't pull the
 * cursor away from the legitimate read position.
 *
 * Pure function — no DOM, no time, no side effects. Tested in isolation.
 */
export function alignTranscript(
  transcript: TranscriptToken[],
  script: Word[],
  prevCursor: number,
  options: AlignOptions,
): AlignmentResult {
  const T = transcript.length;
  const remaining = script.length - prevCursor;

  if (T === 0 || remaining <= 0) {
    return emptyResult(prevCursor);
  }

  const W = Math.min(options.windowSize, remaining);

  // DP grid: score[i][j] = best local alignment consuming transcript[0..i]
  // and script[prevCursor..prevCursor+j]. back[i][j] = how we got here.
  const score: number[][] = new Array(T + 1);
  const back: Uint8Array[] = new Array(T + 1);
  for (let i = 0; i <= T; i++) {
    score[i] = new Array<number>(W + 1).fill(0);
    back[i] = new Uint8Array(W + 1); // defaults to Step.Start (=0)
  }

  let bestI = 0;
  let bestJ = 0;
  let bestScore = 0;
  let bestEffective = -Infinity;

  for (let i = 1; i <= T; i++) {
    const t = transcript[i - 1];
    for (let j = 1; j <= W; j++) {
      const s = script[prevCursor + j - 1];
      const pair = pairScore(t, s);

      const dScore = score[i - 1][j - 1] + pair;
      const uScore = score[i - 1][j] + options.gapTranscript;
      const lScore = score[i][j - 1] + options.gapScript;

      let cell = 0;
      let step: Step = Step.Start;
      if (dScore > cell) {
        cell = dScore;
        step = Step.Diagonal;
      }
      if (uScore > cell) {
        cell = uScore;
        step = Step.Up;
      }
      if (lScore > cell) {
        cell = lScore;
        step = Step.Left;
      }

      score[i][j] = cell;
      back[i][j] = step;

      if (cell > 0) {
        const effective = cell - j * options.positionalBias;
        if (effective > bestEffective) {
          bestEffective = effective;
          bestScore = cell;
          bestI = i;
          bestJ = j;
        }
      }
    }
  }

  if (bestScore === 0) {
    return emptyResult(prevCursor);
  }

  // Traceback from the chosen end cell. Counts exact and phonetic matches
  // separately so the "is this match real" gate uses only positive
  // D-moves; mismatch diagonals inflate matchCount without inflating
  // exact/phonetic counts.
  let i = bestI;
  let j = bestJ;
  let exactMatches = 0;
  let phoneticMatches = 0;
  let totalDMoves = 0;
  let firstMatchJ = -1;
  let lastMatchJ = -1;

  while (i > 0 && j > 0) {
    const step = back[i][j] as Step;
    if (step === Step.Start) break;

    if (step === Step.Diagonal) {
      const t = transcript[i - 1];
      const s = script[prevCursor + j - 1];
      const isExact =
        t.normalized !== "" &&
        s.normalized !== "" &&
        t.normalized === s.normalized;
      const isPhonetic =
        !isExact &&
        t.phoneticKey !== "" &&
        s.phoneticKey !== "" &&
        t.phoneticKey === s.phoneticKey;
      totalDMoves++;
      if (isExact) exactMatches++;
      else if (isPhonetic) phoneticMatches++;
      if (isExact || isPhonetic) {
        if (lastMatchJ === -1) lastMatchJ = j;
        firstMatchJ = j;
      }
      i--;
      j--;
    } else if (step === Step.Up) {
      i--;
    } else {
      // Left
      j--;
    }
  }

  const positiveMatches = exactMatches + phoneticMatches;
  const confidence =
    totalDMoves > 0 ? bestScore / (totalDMoves * MATCH) : 0;

  const matchedRange: [number, number] | null =
    firstMatchJ !== -1 && lastMatchJ !== -1
      ? [prevCursor + firstMatchJ - 1, prevCursor + lastMatchJ - 1]
      : null;

  // Main acceptance gate.
  if (
    positiveMatches >= options.minMatchedWords &&
    confidence >= options.threshold
  ) {
    return {
      cursor: prevCursor + bestJ,
      confidence,
      matchedRange,
      exactMatches,
      phoneticMatches,
    };
  }

  // Special case: a single positive match at j=1 (the next expected
  // word). Without it, word-by-word tracking stalls when Deepgram
  // delivers one token at a time, since minMatched=2 blocks a single
  // confident match.
  if (bestJ === 1 && positiveMatches >= 1) {
    return {
      cursor: prevCursor + 1,
      confidence,
      matchedRange: [prevCursor, prevCursor],
      exactMatches,
      phoneticMatches,
    };
  }

  return {
    cursor: prevCursor,
    confidence,
    matchedRange: null,
    exactMatches,
    phoneticMatches,
  };
}

function pairScore(t: TranscriptToken, s: Word): number {
  if (t.normalized === "" || s.normalized === "") return MISMATCH;
  if (t.normalized === s.normalized) return MATCH;
  if (t.phoneticKey !== "" && t.phoneticKey === s.phoneticKey) {
    return PHONETIC_MATCH;
  }
  return MISMATCH;
}

function emptyResult(prevCursor: number): AlignmentResult {
  return {
    cursor: prevCursor,
    confidence: 0,
    matchedRange: null,
    exactMatches: 0,
    phoneticMatches: 0,
  };
}
