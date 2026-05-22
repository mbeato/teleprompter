import { describe, expect, it } from "vitest";
import {
  buildSocketUrl,
  parseTranscriptMessage,
} from "../deepgram-client";

describe("buildSocketUrl", () => {
  it("targets the Deepgram live-listen endpoint", () => {
    const url = new URL(buildSocketUrl());
    expect(url.protocol).toBe("wss:");
    expect(url.host).toBe("api.deepgram.com");
    expect(url.pathname).toBe("/v1/listen");
  });

  it("includes the empirically-verified query params", () => {
    const url = new URL(buildSocketUrl());
    expect(url.searchParams.get("model")).toBe("nova-2");
    expect(url.searchParams.get("language")).toBe("en-US");
    expect(url.searchParams.get("interim_results")).toBe("true");
    expect(url.searchParams.get("punctuate")).toBe("false");
    expect(url.searchParams.get("smart_format")).toBe("false");
    expect(url.searchParams.get("endpointing")).toBe("50");
  });

  it("omits the encoding param so Deepgram autodetects the WebM container", () => {
    const url = new URL(buildSocketUrl());
    expect(url.searchParams.has("encoding")).toBe(false);
  });
});

describe("parseTranscriptMessage", () => {
  const results = (text: string, is_final: boolean) =>
    JSON.stringify({
      type: "Results",
      is_final,
      channel: { alternatives: [{ transcript: text }] },
    });

  it("extracts text and isFinal from a Results message", () => {
    expect(parseTranscriptMessage(results("hello world", false))).toEqual({
      text: "hello world",
      isFinal: false,
    });
    expect(parseTranscriptMessage(results("done", true))).toEqual({
      text: "done",
      isFinal: true,
    });
  });

  it("returns null on empty transcript (Deepgram silence frames)", () => {
    expect(parseTranscriptMessage(results("", false))).toBeNull();
  });

  it("returns null on non-Results message types", () => {
    expect(
      parseTranscriptMessage(JSON.stringify({ type: "Metadata" })),
    ).toBeNull();
    expect(
      parseTranscriptMessage(JSON.stringify({ type: "SpeechStarted" })),
    ).toBeNull();
  });

  it("returns null on malformed input", () => {
    expect(parseTranscriptMessage("not json")).toBeNull();
    expect(parseTranscriptMessage(123)).toBeNull();
    expect(parseTranscriptMessage(null)).toBeNull();
    expect(parseTranscriptMessage(JSON.stringify({}))).toBeNull();
  });

  it("returns null when transcript is a number (untrusted server payload)", () => {
    const raw = JSON.stringify({
      type: "Results",
      is_final: true,
      channel: { alternatives: [{ transcript: 42 }] },
    });
    expect(parseTranscriptMessage(raw)).toBeNull();
  });

  it("returns null when transcript is an object", () => {
    const raw = JSON.stringify({
      type: "Results",
      channel: { alternatives: [{ transcript: { value: "nope" } }] },
    });
    expect(parseTranscriptMessage(raw)).toBeNull();
  });

  it("returns null when transcript is null or missing", () => {
    const rawNull = JSON.stringify({
      type: "Results",
      channel: { alternatives: [{ transcript: null }] },
    });
    const rawMissing = JSON.stringify({
      type: "Results",
      channel: { alternatives: [{}] },
    });
    expect(parseTranscriptMessage(rawNull)).toBeNull();
    expect(parseTranscriptMessage(rawMissing)).toBeNull();
  });
});
