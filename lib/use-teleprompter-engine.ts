"use client";

import type { Word } from "./tokenize";

/**
 * Engine scaffold. Real implementation — ASR session management,
 * transcript-to-script alignment, monotonic cursor advance — gets
 * built up in subsequent commits. This stub returns static state so
 * the UI compiles and renders.
 */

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

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function useTeleprompterEngine(_script: Word[]): EngineState {
  return {
    cursor: 0,
    status: "listening",
    error: null,
    debug: {
      confidence: 0,
      matchedRange: null,
      stuckCount: 0,
      recentTokens: [],
    },
  };
}
