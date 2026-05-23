import { describe, expect, it } from "vitest";
import { tokenize } from "../tokenize";
import { normalize, phoneticKey } from "../normalize";
import {
  alignTranscript,
  DEFAULT_OPTIONS,
  REENTRY_OPTIONS,
  type TranscriptToken,
} from "../alignment";

const transcript = (s: string): TranscriptToken[] =>
  s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => ({ normalized: normalize(w), phoneticKey: phoneticKey(w) }));

describe("alignTranscript — happy path", () => {
  it("advances cursor through an exact multi-word match", () => {
    const script = tokenize("the quick brown fox jumps over the lazy dog");
    const result = alignTranscript(
      transcript("the quick brown"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(3);
    expect(result.exactMatches).toBe(3);
  });

  it("never returns a cursor less than prevCursor", () => {
    const script = tokenize("the quick brown fox");
    const result = alignTranscript(
      transcript("entirely off script content"),
      script,
      2,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBeGreaterThanOrEqual(2);
  });

  it("holds the cursor on empty transcript", () => {
    const script = tokenize("the quick brown fox");
    const result = alignTranscript([], script, 1, DEFAULT_OPTIONS);
    expect(result.cursor).toBe(1);
  });

  it("holds the cursor when the script is exhausted", () => {
    const script = tokenize("the quick brown fox");
    const result = alignTranscript(
      transcript("anything"),
      script,
      script.length,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(script.length);
  });
});

describe("alignTranscript — single-word advance (j=1 special case)", () => {
  it("advances cursor by 1 on a single exact match at the next expected word", () => {
    const script = tokenize("the quick brown fox jumps");
    // Single transcript token == script[prevCursor]. Default minMatched=2
    // would block this without the special case.
    const result = alignTranscript(
      transcript("the"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(1);
  });

  it("advances cursor by 1 on a single phonetic match at the next expected word", () => {
    const script = tokenize("their house is blue");
    const result = alignTranscript(
      transcript("there"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(1);
  });

  it("does NOT advance on a single match that is NOT at the next expected word", () => {
    // transcript contains "fox" — that matches script[3], but prev cursor
    // is 0 ("the"). A single match 3 words ahead is a coincidence, not a
    // confident advance. Keep cursor put.
    const script = tokenize("the quick brown fox jumps");
    const result = alignTranscript(
      transcript("fox"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(0);
  });
});

describe("alignTranscript — robustness to imperfect speech", () => {
  it("absorbs a single skipped script word (transcript misses one word)", () => {
    // Script: the quick brown fox. Transcript: the brown fox (skipped "quick").
    const script = tokenize("the quick brown fox jumps over the lazy dog");
    const result = alignTranscript(
      transcript("the brown fox"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(4);
  });

  it("absorbs an inserted ad-lib word in the transcript", () => {
    const script = tokenize("the quick brown fox jumps");
    const result = alignTranscript(
      transcript("the um quick brown"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(3);
  });

  it("anchors on shared content words during rephrasing", () => {
    // Script: "i went to the store today"
    // Transcript: "i headed to the shop today"
    // Anchors: i, to, the, today. Words went/headed and store/shop differ.
    const script = tokenize("i went to the store today");
    const result = alignTranscript(
      transcript("i headed to the shop today"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(6);
  });

  it("matches via the phonetic layer on homophones", () => {
    const script = tokenize("their house is built on sand");
    const result = alignTranscript(
      transcript("there house is"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(3);
    expect(result.phoneticMatches).toBeGreaterThanOrEqual(1);
  });

  it("holds cursor when transcript is fully off-script noise", () => {
    const script = tokenize("the quick brown fox jumps over the lazy dog");
    const result = alignTranscript(
      transcript("xylophone marshmallow zephyr"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(0);
  });
});

describe("alignTranscript — the keeper bug (repeated phrase)", () => {
  // Repeated 'the keeper' in the script must NOT yank the cursor to a
  // later occurrence when the user is reading the earlier one.
  const SCRIPT = tokenize(
    "alpha beta the keeper climbed the stairs gamma delta " +
      "epsilon zeta the keeper climbed the stairs eta theta " +
      "iota kappa the keeper climbed the stairs lambda mu",
  );

  it("from the start, picks the first 'the keeper', not the second or third", () => {
    const result = alignTranscript(
      transcript("the keeper"),
      SCRIPT,
      0,
      DEFAULT_OPTIONS,
    );
    // First "the keeper" is at indices 2-3. After matching both, cursor=4.
    expect(result.cursor).toBe(4);
  });

  it("from prev=10, picks the second 'the keeper', not the third", () => {
    const result = alignTranscript(
      transcript("the keeper climbed"),
      SCRIPT,
      10,
      DEFAULT_OPTIONS,
    );
    // Second "the keeper climbed" ends at index 13. cursor=14.
    expect(result.cursor).toBe(14);
  });

  it("a 2-match near prevCursor beats a 3-match 50+ words away", () => {
    // 30 words of filler, then 'foo bar baz' three times. From cursor 0,
    // recent transcript 'foo bar' should jump to first 'foo bar', not the
    // third.
    const text =
      Array(50).fill("filler").join(" ") +
      " foo bar baz " +
      Array(20).fill("filler").join(" ") +
      " foo bar baz " +
      Array(20).fill("filler").join(" ") +
      " foo bar baz";
    const script = tokenize(text);
    // Use a window large enough to see all three occurrences.
    const wide = { ...DEFAULT_OPTIONS, windowSize: 200 };
    const result = alignTranscript(
      transcript("foo bar"),
      script,
      0,
      wide,
    );
    // First 'foo bar baz' starts at index 50. Match ends at index 51 → cursor=52.
    expect(result.cursor).toBe(52);
  });
});

describe("alignTranscript — gap_script tuning", () => {
  it("default gapScript=-1 does NOT chase a distant single match by skipping 3+ words", () => {
    // 'red green blue yellow purple orange black'. Cursor at 0. Transcript
    // 'purple' — one exact match 4 words ahead. Default mode should hold
    // cursor (single match, not at j=1).
    const script = tokenize("red green blue yellow purple orange black");
    const result = alignTranscript(
      transcript("purple"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    expect(result.cursor).toBe(0);
  });
});

describe("alignTranscript — match count semantics", () => {
  it("counts only positive-scoring D-moves toward minMatched gate", () => {
    // Construct: 1 exact match + a stretch of mismatches that the
    // traceback walks over. The gate should fail because exact+phonetic
    // matches < 2, even if total D-moves >= 2.
    const script = tokenize("alpha beta gamma delta");
    const strict = { ...DEFAULT_OPTIONS, minMatchedWords: 2 };
    const result = alignTranscript(
      transcript("alpha qqq rrr"),
      script,
      0,
      strict,
    );
    // Only 'alpha' is a real match. Single-match-at-j=1 fallback should
    // still advance by 1 (exact at next expected word).
    expect(result.cursor).toBe(1);
    expect(result.exactMatches).toBe(1);
  });
});

describe("alignTranscript — re-entry mode", () => {
  it("with reentry options, jumps cursor forward to find a match beyond the default window", () => {
    // Cursor at 0. Default window is 20; a strong 3-match exists at
    // position 20+. Re-entry widens to 30 and lowers the threshold so
    // this match becomes reachable.
    const filler = Array(20).fill("filler").join(" ");
    const script = tokenize(`${filler} the keeper climbed the spiral stairs`);
    const result = alignTranscript(
      transcript("the keeper climbed"),
      script,
      0,
      REENTRY_OPTIONS,
    );
    // 'the keeper climbed' starts at index 20. After matching, cursor=23.
    expect(result.cursor).toBe(23);
  });

  it("re-entry requires the higher min-matched-words bar (3) so weak signals don't trigger jumps", () => {
    const filler = Array(20).fill("filler").join(" ");
    const script = tokenize(`${filler} the keeper sat quietly`);
    // Match falls inside the reentry window (30) but only 2 positive
    // matches — below reentry's minMatched=3 gate.
    const result = alignTranscript(
      transcript("the keeper"),
      script,
      0,
      REENTRY_OPTIONS,
    );
    expect(result.cursor).toBe(0);
  });
});

describe("alignTranscript — matchedRange", () => {
  it("reports the absolute script-index range covered by the alignment", () => {
    const script = tokenize("the quick brown fox jumps over");
    const result = alignTranscript(
      transcript("brown fox jumps"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    // 'brown fox jumps' = script[2..4].
    expect(result.matchedRange).toEqual([2, 4]);
    expect(result.cursor).toBe(5);
  });
});

describe("alignTranscript — direction tokens", () => {
  it("naturally gaps over [pause] / [look up] cues", () => {
    const script = tokenize("welcome to the show [pause] please be seated");
    const result = alignTranscript(
      transcript("welcome to the show please"),
      script,
      0,
      DEFAULT_OPTIONS,
    );
    // [pause] is index 4. After 'please' (index 5), cursor=6.
    expect(result.cursor).toBe(6);
  });
});
