"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DebugOverlay } from "./DebugOverlay";
import { useTeleprompterEngine } from "@/lib/use-teleprompter-engine";
import type { Word } from "@/lib/tokenize";

type Props = {
  script: Word[];
  onBack: () => void;
};

const VISIBLE_LINES = 4;
const WORDS_PER_LINE = 5;
// Logical-active row sits at slot 0 (top of visible area). Deepgram has
// ~200-300ms inherent latency between speech and transcript, so the
// row the reader's eyes are ACTUALLY on lags the cursor's row by ~1
// line of content. With the logical row at slot 0, the visually-active
// row naturally settles at slot 1 — the eye-comfortable "2nd row"
// position pro teleprompters use.
// Setting this to 1 puts the logical row at slot 1 but then lag pushes
// the visual row to slot 2/3, which feels too low.
const CURRENT_LINE_INDEX = 0;

// Critically-damped scroll: each frame closes a fixed fraction of the
// remaining gap (exponential approach). No velocity state, no momentum,
// therefore no bounce. Rate-limited bidirectional tracking — scrollTop
// eases toward target whether the gap is positive (normal cursor
// advance) or negative (viewport shrink on rotate makes lineHeight
// drop and the prior scrollTop is now above target).
//
// SCROLL_TAU is the time constant in seconds. A gap closes ~63% per
// TAU, ~95% in 3*TAU. 0.15s closes a per-word 10px target in ~350ms —
// fast enough to keep up with normal reading pace (≥3 wps means a new
// cursor update arrives every ~300ms) without snapping. Earlier 0.35s
// left scroll permanently lagging since each word's catch-up took
// longer than the gap between Deepgram interims.
const SCROLL_TAU = 0.15;
// Hard cap for big jumps. Works alongside the engine's time-based
// cursor velocity cap (10 wps + 5-word burst). At 10 px/word and
// 10 wps max cursor velocity, scroll only needs ~100 px/s to keep
// up with the worst legitimate case; 800 px/s gives generous headroom
// so catch-ups feel responsive without becoming visible lurches.
const MAX_CATCHUP_PX_PER_SEC = 800;
// Delay the row transition by this many words past the row boundary.
// Without it, scroll transitions exactly when the reader finishes the
// last word of a row, before their eyes have shifted to the next line.
// 3 words is roughly the time-to-glance + first-word-utterance window.
const ROW_TRANSITION_LOOKAHEAD_WORDS = 3;

/**
 * The reading surface. Renders the script as fixed rows of exactly
 * WORDS_PER_LINE words and smoothly chases the confirmed cursor with
 * an exponential ease — no prediction, no momentum, no overshoot.
 *
 * Layout: every row is a block element holding ≤5 words, so the
 * per-line word count is structurally enforced regardless of word
 * lengths. (Letting flexbox/inline-flow choose breaks lets short-word
 * runs pack 6–7 onto a line, which violates the spec.)
 *
 * Scroll: each frame closes a fraction `1 - exp(-dt/TAU)` of the
 * remaining gap toward the cursor-derived target, capped at
 * MAX_CATCHUP_PX_PER_SEC. Tracking is bidirectional so viewport
 * resize (landscape → portrait) recovers the active row instead of
 * leaving it stranded above the visible area.
 */
export function Teleprompter({ script, onBack }: Props) {
  const { cursor, status, error, debug } = useTeleprompterEngine(script);
  const debugMode = useDebugMode();
  useScreenWakeLock();

  const containerRef = useRef<HTMLDivElement>(null);

  // Capture the cursor in a ref the rAF loop can read without
  // restarting on every cursor change.
  const cursorRef = useRef(0);
  cursorRef.current = cursor;

  // Pre-chunk into fixed-width rows so render layout matches scroll
  // math (rows * lineHeight = scrollHeight; pxPerWord = lineHeight/N).
  const rows = useMemo(() => {
    const out: Word[][] = [];
    for (let i = 0; i < script.length; i += WORDS_PER_LINE) {
      out.push(script.slice(i, i + WORDS_PER_LINE));
    }
    return out;
  }, [script]);

  // Single continuous rAF loop that lives for the lifetime of the
  // component. Reads cursor from a ref so it doesn't restart on update.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let raf = 0;
    let lastFrameTime = performance.now();

    const tick = () => {
      const container = containerRef.current;
      if (!container) {
        raf = requestAnimationFrame(tick);
        return;
      }

      const now = performance.now();
      const frameDt = Math.min(0.1, (now - lastFrameTime) / 1000);
      lastFrameTime = now;

      // Line-quantized target with a transition lookahead. Scroll only
      // changes at row boundaries, and the boundary trigger is delayed
      // by ROW_TRANSITION_LOOKAHEAD_WORDS — so when the cursor crosses
      // from row N to row N+1, the transition doesn't fire until the
      // reader has spoken into row N+1. This solves the "line disappears
      // before I start reading the next one" problem: row N stays at
      // slot 0 through the boundary while the reader's eyes glance to
      // the next line, and only after they've started speaking it
      // does scroll glide to put row N+1 at slot 0.
      //
      // 3 words of lookahead = roughly the time between "I just said
      // the last word of this row" and "I'm now committed to the next
      // row." Adjust up if scroll still feels too eager, down if rows
      // linger past your read pace.
      const computed = getComputedStyle(container);
      let lineHeight = parseFloat(computed.lineHeight);
      if (!Number.isFinite(lineHeight) || lineHeight < 4) {
        // Some browsers return the unitless number ("1.25") or "normal"
        // for getComputedStyle().lineHeight on unitless `line-height`.
        // Fall back to fontSize * the Tailwind leading-[1.25] ratio.
        const fontSize = parseFloat(computed.fontSize);
        lineHeight = Number.isFinite(fontSize) ? fontSize * 1.25 : 50;
      }

      const adjustedCursor = Math.max(
        0,
        cursorRef.current - ROW_TRANSITION_LOOKAHEAD_WORDS,
      );
      const currentRow = Math.floor(adjustedCursor / WORDS_PER_LINE);
      const target = Math.max(0, lineHeight * currentRow);

      const delta = target - container.scrollTop;
      if (Math.abs(delta) < 0.5) {
        raf = requestAnimationFrame(tick);
        return;
      }

      // Critically-damped exponential approach: each frame closes a
      // fixed fraction of the remaining gap. Rate-limited bidirectional
      // tracking — works forward (delta > 0, normal catch-up) and
      // backward (delta < 0, e.g. viewport shrink on rotate where
      // lineHeight drops and the prior scrollTop is now above target).
      // Without the backward branch, an orientation change would leave
      // the active row scrolled off-screen until the next cursor advance.
      const easeFraction = 1 - Math.exp(-frameDt / SCROLL_TAU);
      const easedStep = delta * easeFraction;
      const cap = MAX_CATCHUP_PX_PER_SEC * frameDt;
      const cappedStep = Math.sign(delta) * Math.min(Math.abs(easedStep), cap);
      container.scrollTop = container.scrollTop + cappedStep;

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [script.length]);

  return (
    <main className="relative flex min-h-screen flex-col">
      <button
        type="button"
        onClick={onBack}
        className="absolute left-6 top-6 z-10 text-sm text-neutral-400 underline-offset-4 hover:text-neutral-200 hover:underline"
      >
        ← back
      </button>

      <StatusBadge status={status} error={error} />

      {/* Vertical anchor at the top, not the middle. On a laptop the
          webcam sits above the screen, so pinning the reading surface
          near the top of the viewport keeps the reader's eyes close
          to the camera. pt-20 / pt-24 clears the absolute-positioned
          back button and status badge sitting at top-6. */}
      <div className="flex flex-1 items-start justify-center px-4 pt-20 sm:px-8 sm:pt-24">
        <div className="relative w-full max-w-5xl">
          <div
            ref={containerRef}
            aria-label="teleprompter"
            // Font sizes are picked so 5 typical words fit on one visual
            // line at each breakpoint. With `whitespace-nowrap` on every
            // row (below), a row that doesn't fit doesn't wrap — it just
            // clips to the right edge. Base is sized for the 320px
            // viewport floor (older iPhones): at 20px font, ~30 chars
            // × ~0.5em ≈ 300px, which fits the 288px inner width
            // (320px - px-4 = 32px horizontal padding) for most rows.
            // Was 2.5/3.25/4/5rem (mobile wrapped to 2 lines, breaking
            // scroll math); 1.5rem still clipped 5-word rows on 320px
            // viewports. sm: and up unchanged.
            className="overflow-hidden text-center text-[1.25rem] font-semibold leading-[1.25] tracking-tight text-neutral-100 sm:text-[2.25rem] md:text-[2.75rem] lg:text-[3.75rem]"
            style={{
              height: `calc(${VISIBLE_LINES} * 1.25em)`,
              // Top edge stays opaque so the current word (line 1) reads
              // fully; only the bottom fades so upcoming text appears
              // softly instead of getting clipped.
              maskImage:
                "linear-gradient(to bottom, #000 0%, #000 80%, transparent 100%)",
              WebkitMaskImage:
                "linear-gradient(to bottom, #000 0%, #000 80%, transparent 100%)",
            }}
          >
            {/* Top spacer renders CURRENT_LINE_INDEX blank slots above
                the first content row, so at scrollTop=0 the first row
                sits at the intended slot (not flush at the top). Math
                in the scroll loop then maps cursor=0 → scrollTop=0
                cleanly. */}
            {CURRENT_LINE_INDEX > 0 && (
              <div
                aria-hidden
                style={{ height: `calc(${CURRENT_LINE_INDEX} * 1.25em)` }}
              />
            )}
            {rows.map((row, rowIdx) => (
              // whitespace-nowrap + overflow-hidden: a row is one
              // visual line, full stop. Anything that would have
              // wrapped just clips off the right edge instead of
              // breaking the scroll math. The active word lives at
              // the left side of the row, so clipping the tail of a
              // particularly long row is acceptable — the next row
              // shows the remainder.
              <div
                key={rowIdx}
                className="overflow-hidden whitespace-nowrap"
              >
                {row.map((word, i) => (
                  <span
                    key={i}
                    className={
                      word.kind === "direction"
                        ? "italic text-neutral-500"
                        : undefined
                    }
                  >
                    {word.text}
                    {i < row.length - 1 ? " " : ""}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      {debugMode && (
        <DebugOverlay
          cursor={cursor}
          totalWords={script.length}
          status={status}
          debug={debug}
        />
      )}
    </main>
  );
}

/**
 * Holds a Screen Wake Lock for the lifetime of the teleprompter view so
 * the phone/tablet screen doesn't dim or sleep while reading. The lock
 * is auto-released by the browser when the tab loses visibility; we
 * re-request it on visibilitychange so coming back from background
 * restores the keep-awake.
 */
function useScreenWakeLock(): void {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;

    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    const request = async () => {
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (cancelled) {
          void lock.release();
          return;
        }
        sentinel = lock;
      } catch {
        // Permission denied or unsupported in this context — silently noop.
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && sentinel === null) {
        void request();
      }
    };

    void request();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void sentinel?.release();
      sentinel = null;
    };
  }, []);
}

function useDebugMode(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setEnabled(params.get("debug") === "1");
  }, []);
  return enabled;
}

function StatusBadge({
  status,
  error,
}: {
  status: ReturnType<typeof useTeleprompterEngine>["status"];
  error: string | null;
}) {
  const label =
    status === "connecting"
      ? "connecting…"
      : status === "listening"
        ? "listening"
        : status === "reentry"
          ? "listening for re-entry…"
          : status === "error"
            ? `error: ${error ?? "unknown"}`
            : "closed";

  const tone =
    status === "listening"
      ? "bg-green-500/20 text-green-300"
      : status === "reentry"
        ? "bg-amber-500/20 text-amber-300"
        : status === "error"
          ? "bg-red-500/20 text-red-300"
          : "bg-neutral-700/40 text-neutral-300";

  return (
    <div
      className={`absolute right-6 top-6 z-10 rounded-full px-3 py-1 text-xs font-medium ${tone}`}
    >
      {label}
    </div>
  );
}
