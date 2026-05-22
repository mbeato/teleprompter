"use client";

import { useEffect, useRef, useState } from "react";
import {
  alignTranscript,
  DEFAULT_OPTIONS,
  REENTRY_OPTIONS,
  type TranscriptToken,
} from "./alignment";
import {
  startDeepgramSession,
  type DeepgramSession,
  type SessionStatus,
} from "./deepgram-client";
import { normalize, phoneticKey } from "./normalize";
import type { Word } from "./tokenize";

export type EngineStatus =
  | "connecting"
  | "listening"
  | "reentry"
  | "error"
  | "closed";

export type EngineDebug = {
  confidence: number;
  matchedRange: [number, number] | null;
  stuckCount: number;
  recentTokens: string[];
};

export type EngineState = {
  cursor: number;
  status: EngineStatus;
  error: string | null;
  debug: EngineDebug;
};

// Recent-transcript window the aligner sees on each tick. Wide enough to
// span a typical sentence, short enough to avoid dragging stale tokens
// into the score.
const RECENT_WINDOW_TOKENS = 12;
// How long the cursor must sit without advancing before we switch to
// re-entry mode. Time-based on purpose: counting alignment attempts
// trips on noise (an interim that doesn't advance shouldn't count as
// "stuck"); a real off-script gap takes seconds, not events.
const REENTRY_AFTER_MS = 2500;
// Number of recently finalized segments retained for the rolling window.
// At ~1 final/second, 5 segments ≈ 5 seconds of speech — plenty of
// runway past the 12-token recent window.
const FINALIZED_KEEP = 5;

/**
 * Drives the teleprompter cursor from a Deepgram live-listen session.
 *
 * Flow per transcript event:
 *  1. Update finalized history (or replace the current interim).
 *  2. Rebuild the last RECENT_WINDOW_TOKENS tokens.
 *  3. Hash + short-circuit if identical to the previous tick (Deepgram
 *     re-emits the same interim 2-3x; without this guard the alignment
 *     runs needlessly and the stuck counter inflates).
 *  4. Run alignment in DEFAULT mode, or REENTRY if the cursor has been
 *     stalled for > REENTRY_AFTER_MS.
 *  5. Monotonically advance the cursor; reset the no-progress timer if
 *     it actually moved.
 *
 * Cursor velocity is NOT capped here. The handoff documents this as a
 * source of "scroll while not talking" — when alignment legitimately
 * needs a +12 jump, releasing it gradually feels worse than the
 * occasional big leap. Trust the alignment; the UI's eased scroll
 * smooths the motion.
 */
export function useTeleprompterEngine(script: Word[]): EngineState {
  const [state, setState] = useState<EngineState>({
    cursor: 0,
    status: "connecting",
    error: null,
    debug: {
      confidence: 0,
      matchedRange: null,
      stuckCount: 0,
      recentTokens: [],
    },
  });

  // Keep the latest script in a ref so async handlers always see the
  // current value without re-running the effect.
  const scriptRef = useRef(script);
  scriptRef.current = script;

  useEffect(() => {
    if (scriptRef.current.length === 0) return;

    let cancelled = false;
    // Shared with the deepgram-client so it can bail at the next
    // await boundary on Strict-Mode double-mount, instead of leaving
    // a half-initialized getUserMedia stream behind.
    const cancelToken = { cancelled: false };
    let session: DeepgramSession | null = null;

    let cursor = 0;
    const finalized: string[] = [];
    let interim = "";
    let lastHash = "";
    // Sentinel: 0 means "no advance yet." First alignment must use
    // DEFAULT_OPTIONS even if the user took a long time to start speaking.
    let lastAdvanceAt = 0;
    let stuckCount = 0;

    const onTranscript = ({
      text,
      isFinal,
    }: {
      text: string;
      isFinal: boolean;
    }) => {
      if (cancelled) return;

      if (isFinal) {
        finalized.push(text);
        if (finalized.length > FINALIZED_KEEP) finalized.shift();
        interim = "";
      } else {
        interim = text;
      }

      const combined = `${finalized.join(" ")} ${interim}`.trim();
      if (!combined) return;
      const allTokens = combined.split(/\s+/);
      const recent = allTokens.slice(-RECENT_WINDOW_TOKENS);
      const hash = recent.join(" ");
      // Identical-interim debounce. Deepgram re-emits the same interim
      // 2-3x near pauses; alignment would otherwise re-run with no new
      // information.
      if (hash === lastHash) return;
      lastHash = hash;

      const tokens: TranscriptToken[] = recent.map((w) => ({
        normalized: normalize(w),
        phoneticKey: phoneticKey(w),
      }));

      const now = performance.now();
      const inReentry =
        lastAdvanceAt !== 0 && now - lastAdvanceAt > REENTRY_AFTER_MS;
      const options = inReentry ? REENTRY_OPTIONS : DEFAULT_OPTIONS;

      const result = alignTranscript(
        tokens,
        scriptRef.current,
        cursor,
        options,
      );

      const advanced = result.cursor > cursor;
      if (advanced) {
        cursor = result.cursor;
        lastAdvanceAt = now;
        stuckCount = 0;
      } else {
        stuckCount += 1;
      }

      setState((prev) => ({
        cursor,
        // Hold "error" if it was set elsewhere; otherwise reflect
        // re-entry vs listening from the alignment-side timer.
        status:
          prev.status === "error"
            ? "error"
            : !advanced && inReentry
              ? "reentry"
              : "listening",
        error: prev.error,
        debug: {
          confidence: result.confidence,
          matchedRange: result.matchedRange,
          stuckCount,
          recentTokens: recent,
        },
      }));
    };

    const onError = (message: string) => {
      if (cancelled) return;
      setState((prev) => ({ ...prev, status: "error", error: message }));
      // Release the mic on terminal failure. Microtask defers the stop
      // so the deepgram-client can finish emitting the current error
      // event before we re-enter it.
      queueMicrotask(() => void session?.stop());
    };

    const onStatusChange = (next: SessionStatus) => {
      if (cancelled) return;
      setState((prev) => {
        if (prev.status === "error") return prev;
        // The transcript handler owns the listening/reentry distinction —
        // don't fight it when Deepgram says "listening."
        if (next === "listening" && prev.status === "reentry") return prev;
        // Token rotation fires "reconnecting" mid-session — keep the
        // amber re-entry badge instead of flashing back to "connecting."
        if (next === "reconnecting" && prev.status === "reentry") return prev;
        const engineStatus: EngineStatus =
          next === "reconnecting"
            ? "connecting"
            : next === "listening"
              ? "listening"
              : next === "connecting"
                ? "connecting"
                : "closed";
        return { ...prev, status: engineStatus };
      });
    };

    startDeepgramSession(
      { onTranscript, onError, onStatusChange },
      { cancelToken },
    )
      .then((s) => {
        if (cancelled) {
          void s.stop();
          return;
        }
        session = s;
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        onError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      cancelToken.cancelled = true;
      void session?.stop();
    };
  }, [script.length]);

  return state;
}
