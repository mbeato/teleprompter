import { describe, it, expect, beforeEach } from "vitest";
import { checkRateLimit, _config, _resetForTests } from "../rate-limit";

const { WINDOW_MS, MAX_REQUESTS } = _config;

describe("checkRateLimit", () => {
  beforeEach(() => _resetForTests());

  it("allows the first request from a fresh key", () => {
    expect(checkRateLimit("1.1.1.1", 0)).toEqual({ allowed: true });
  });

  it("allows up to the configured maximum within a window", () => {
    for (let i = 0; i < MAX_REQUESTS; i++) {
      expect(checkRateLimit("ip", i * 100)).toEqual({ allowed: true });
    }
  });

  it("blocks the request that crosses the limit, with a retry hint", () => {
    for (let i = 0; i < MAX_REQUESTS; i++) {
      checkRateLimit("ip", 0);
    }
    const result = checkRateLimit("ip", 1000);
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.retryAfterSeconds).toBeGreaterThan(0);
      expect(result.retryAfterSeconds).toBeLessThanOrEqual(WINDOW_MS / 1000);
    }
  });

  it("resets after the window elapses", () => {
    for (let i = 0; i < MAX_REQUESTS; i++) {
      checkRateLimit("ip", 0);
    }
    expect(checkRateLimit("ip", WINDOW_MS).allowed).toBe(true);
  });

  it("tracks keys independently", () => {
    for (let i = 0; i < MAX_REQUESTS; i++) {
      checkRateLimit("ip-a", 0);
    }
    expect(checkRateLimit("ip-a", 0).allowed).toBe(false);
    expect(checkRateLimit("ip-b", 0).allowed).toBe(true);
  });
});
