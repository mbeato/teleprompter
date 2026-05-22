import { describe, it, expect } from "vitest";
import { tokenize } from "../tokenize";

describe("tokenize", () => {
  it("splits on whitespace", () => {
    expect(tokenize("hello world").map((w) => w.text)).toEqual(["hello", "world"]);
  });

  it("assigns sequential indices", () => {
    const words = tokenize("a b c d");
    expect(words.map((w) => w.index)).toEqual([0, 1, 2, 3]);
  });

  it("preserves original text but exposes normalized form", () => {
    const [w] = tokenize("Hello,");
    expect(w.text).toBe("Hello,");
    expect(w.normalized).toBe("hello");
  });

  it("computes phonetic key per word", () => {
    const [w] = tokenize("their");
    expect(w.phoneticKey).toBe("thAr");
  });

  it("drops pure-punctuation tokens but keeps surrounding words contiguous", () => {
    const words = tokenize("hello -- world");
    expect(words.map((w) => w.normalized)).toEqual(["hello", "world"]);
    expect(words.map((w) => w.index)).toEqual([0, 1]);
  });

  it("handles multiline scripts", () => {
    const words = tokenize("line one\n\nline two");
    expect(words.map((w) => w.normalized)).toEqual(["line", "one", "line", "two"]);
  });

  it("handles an empty script", () => {
    expect(tokenize("")).toEqual([]);
    expect(tokenize("   ")).toEqual([]);
  });

  it("captures bracketed cues as single direction tokens", () => {
    const words = tokenize("hello [pause] world");
    expect(words.map((w) => w.text)).toEqual(["hello", "[pause]", "world"]);
    expect(words.map((w) => w.kind)).toEqual(["word", "direction", "word"]);
  });

  it("captures multi-word directions intact (no whitespace split inside brackets)", () => {
    const words = tokenize("look [look at camera] me");
    expect(words.map((w) => w.text)).toEqual(["look", "[look at camera]", "me"]);
    expect(words[1].kind).toBe("direction");
  });

  it("direction tokens have empty normalized + phonetic forms", () => {
    const [, direction] = tokenize("hello [pause] world");
    expect(direction.normalized).toBe("");
    expect(direction.phoneticKey).toBe("");
  });

  it("flags sentence-ending tokens", () => {
    const words = tokenize("hello world. another sentence! a question?");
    expect(words.map((w) => w.endsSentence)).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
  });

  it("treats direction tokens as non-sentence-ending", () => {
    const [, direction] = tokenize("hello [pause.] world");
    expect(direction.kind).toBe("direction");
    expect(direction.endsSentence).toBe(false);
  });
});
