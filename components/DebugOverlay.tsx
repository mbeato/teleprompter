"use client";

import type { EngineDebug, EngineStatus } from "@/lib/use-teleprompter-engine";

type Props = {
  cursor: number;
  totalWords: number;
  status: EngineStatus;
  debug: EngineDebug;
};

/**
 * Floating panel that surfaces the alignment engine's internals: cursor
 * position, last confidence score, recent transcript tokens, and the
 * matched script range. Toggled by appending ?debug=1 to the URL.
 *
 * Exists for two reasons: (1) verifying the algorithm works during
 * development without staring at console.log, (2) something concrete
 * to point at when explaining the design in an interview.
 */
export function DebugOverlay({ cursor, totalWords, status, debug }: Props) {
  return (
    <div className="absolute bottom-4 right-4 z-10 w-[calc(100vw-2rem)] max-w-xs rounded-lg border border-neutral-800 bg-neutral-950/90 p-3 font-mono text-[11px] text-neutral-300 backdrop-blur sm:bottom-6 sm:right-6 sm:w-80">
      <div className="mb-2 flex items-center justify-between text-neutral-500">
        <span>debug</span>
        <span>status: {status}</span>
      </div>

      <Row label="cursor" value={`${cursor} / ${totalWords}`} />
      <Row
        label="confidence"
        value={debug.confidence.toFixed(2)}
        tone={
          debug.confidence > 0.7
            ? "text-green-400"
            : debug.confidence > 0.4
              ? "text-yellow-400"
              : "text-red-400"
        }
      />
      <Row label="stuck count" value={String(debug.stuckCount)} />
      <Row
        label="matched"
        value={
          debug.matchedRange
            ? `[${debug.matchedRange[0]}, ${debug.matchedRange[1]}]`
            : "—"
        }
      />

      <div className="mt-2 border-t border-neutral-800 pt-2">
        <div className="mb-1 text-neutral-500">recent tokens</div>
        <div className="whitespace-pre-wrap break-words text-neutral-200">
          {debug.recentTokens.length > 0 ? debug.recentTokens.join(" ") : "—"}
        </div>
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <span className="text-neutral-500">{label}</span>
      <span className={tone ?? "text-neutral-200"}>{value}</span>
    </div>
  );
}
