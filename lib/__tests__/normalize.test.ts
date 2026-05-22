import { describe, it, expect } from "vitest";
import { normalize, phoneticKey } from "../normalize";

describe("normalize", () => {
  it("lowercases", () => {
    expect(normalize("Hello")).toBe("hello");
  });

  it("strips punctuation", () => {
    expect(normalize("hello,")).toBe("hello");
    expect(normalize("--world!")).toBe("world");
  });

  it("collapses contractions by stripping the apostrophe", () => {
    expect(normalize("don't")).toBe("dont");
    expect(normalize("it's")).toBe("its");
  });

  it("preserves digits", () => {
    expect(normalize("2026")).toBe("2026");
  });

  it("returns empty string for pure-punctuation input", () => {
    expect(normalize("--")).toBe("");
    expect(normalize("...")).toBe("");
  });
});

describe("phoneticKey — homophones collide", () => {
  it("their / there / they're", () => {
    expect(phoneticKey("their")).toBe(phoneticKey("there"));
    expect(phoneticKey("they're")).toBe(phoneticKey("there"));
  });

  it("to / too", () => {
    expect(phoneticKey("to")).toBe(phoneticKey("too"));
  });

  it("your / you're", () => {
    expect(phoneticKey("your")).toBe(phoneticKey("you're"));
  });

  it("see / sea", () => {
    expect(phoneticKey("see")).toBe(phoneticKey("sea"));
  });

  it("cell / sell (soft c)", () => {
    expect(phoneticKey("cell")).toBe(phoneticKey("sell"));
  });
});

describe("phoneticKey — silent letters", () => {
  it("knight / nite", () => {
    expect(phoneticKey("knight")).toBe(phoneticKey("nite"));
  });

  it("phone / fone", () => {
    expect(phoneticKey("phone")).toBe(phoneticKey("fone"));
  });

  it("write / rite", () => {
    expect(phoneticKey("write")).toBe(phoneticKey("rite"));
  });
});

describe("phoneticKey — distinct words stay distinct", () => {
  it("cat vs dog", () => {
    expect(phoneticKey("cat")).not.toBe(phoneticKey("dog"));
  });

  it("hello vs world", () => {
    expect(phoneticKey("hello")).not.toBe(phoneticKey("world"));
  });

  it("apple vs orange", () => {
    expect(phoneticKey("apple")).not.toBe(phoneticKey("orange"));
  });
});
