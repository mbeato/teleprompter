"use client";

const DEEPGRAM_WS_URL = "wss://api.deepgram.com/v1/listen";
const CHUNK_MS = 50;

// Ordered MIME candidates: desktop/Android Chromium first (best Opus
// quality), then Safari iOS 14.5+ MP4/AAC. Deepgram autodetects all
// four container formats from the first chunk's header.
const RECORDER_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.5",
  "audio/mp4",
] as const;

// 10s is long enough that Deepgram-side token-TTL drops are excluded,
// short enough to allow legitimate retry budget to refresh between
// recordings. Anything shorter and a flap-loop where opens succeed but
// drop within 1-2s would silently reset the cap forever.
const STABILITY_WINDOW_MS = 10_000;

const RETRY_BACKOFFS_MS = [250, 500, 1000];

/**
 * Empirically-verified Deepgram WS query string.
 *
 *  - model=nova-2          nova-3 works too; both batch interim updates
 *                          server-side at ~1Hz regardless of model
 *  - interim_results=true  re-run alignment on each tick instead of
 *                          waiting for finals
 *  - punctuate=false       saves ~50–100ms post-processing; we normalize
 *  - smart_format=false    same reason
 *  - endpointing=50        fast finalization after pauses
 *  - encoding param omitted: Deepgram auto-detects WebM/Opus from the
 *    container header MediaRecorder emits in its first chunk
 */
export function buildSocketUrl(): string {
  const url = new URL(DEEPGRAM_WS_URL);
  url.searchParams.set("model", "nova-2");
  url.searchParams.set("language", "en-US");
  url.searchParams.set("interim_results", "true");
  url.searchParams.set("punctuate", "false");
  url.searchParams.set("smart_format", "false");
  url.searchParams.set("endpointing", "50");
  return url.toString();
}

export type TranscriptEvent = {
  text: string;
  isFinal: boolean;
};

export type SessionStatus =
  | "connecting"
  | "listening"
  | "reconnecting"
  | "closed";

export type DeepgramHandlers = {
  onTranscript: (event: TranscriptEvent) => void;
  onError: (message: string) => void;
  onStatusChange: (status: SessionStatus) => void;
};

export type DeepgramSession = {
  stop: () => Promise<void>;
};

export type StartDeepgramSessionOptions = {
  // Cooperative cancellation. Set `cancelled = true` from the caller
  // and any in-flight await inside startDeepgramSession will short-
  // circuit, tearing down partial state. Needed because getUserMedia
  // and the token fetch can race a quick user-initiated cancel.
  cancelToken?: { cancelled: boolean };
};

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("MediaRecorder is not available in this browser");
  }
  for (const candidate of RECORDER_MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  throw new Error("MediaRecorder has no supported MIME types in this browser");
}

/**
 * Opens a microphone capture stream, mints a short-lived Deepgram
 * access token, and streams WebM/Opus chunks through a WebSocket.
 *
 * When the socket closes (the dominant case is the token-TTL expiry
 * Deepgram itself initiates), the session transparently re-mints a
 * token, opens a new socket, and spawns a *fresh* MediaRecorder for
 * that socket. The fresh-recorder rule matters: MediaRecorder ships
 * the WebM container header in chunk #0 only, so a recorder shared
 * across socket rotations leaves the new socket unable to decode.
 *
 * One MediaStream is reused for the whole session — re-opening
 * getUserMedia for each rotation introduces audible gaps and re-prompts
 * permission on some browsers.
 */
export async function startDeepgramSession(
  handlers: DeepgramHandlers,
  options?: StartDeepgramSessionOptions,
): Promise<DeepgramSession> {
  let stopped = false;
  let socket: WebSocket | null = null;
  let recorder: MediaRecorder | null = null;
  let reconnectAttempts = 0;
  let stabilityTimer: ReturnType<typeof setTimeout> | null = null;
  const MAX_RECONNECT_ATTEMPTS = 3;
  const cancelToken = options?.cancelToken;

  const isCancelled = () => stopped || cancelToken?.cancelled === true;

  handlers.onStatusChange("connecting");

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

  if (isCancelled()) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("cancelled");
  }

  const clearStabilityTimer = () => {
    if (stabilityTimer !== null) {
      clearTimeout(stabilityTimer);
      stabilityTimer = null;
    }
  };

  const tearDownConnection = () => {
    clearStabilityTimer();
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // already stopped
      }
    }
    recorder = null;
    if (socket && socket.readyState <= WebSocket.OPEN) {
      try {
        socket.close();
      } catch {
        // already closing
      }
    }
    socket = null;
  };

  const openConnection = async (): Promise<void> => {
    if (isCancelled()) return;

    const tokenRes = await fetch("/api/deepgram-token", { method: "POST" });
    if (isCancelled()) throw new Error("cancelled");
    if (!tokenRes.ok) {
      const payload = await tokenRes.json().catch(() => null);
      throw new Error(
        payload?.error ?? `token request failed (${tokenRes.status})`,
      );
    }
    const payload = (await tokenRes.json().catch(() => null)) as
      | { token?: unknown; error?: unknown }
      | null;
    if (isCancelled()) throw new Error("cancelled");
    const token = payload?.token;
    if (typeof token !== "string" || token.length === 0) {
      const errField =
        typeof payload?.error === "string" ? payload.error : null;
      throw new Error(errField ?? "token mint returned no usable token");
    }

    // Sub-protocol auth for browser WS. Deepgram's scheme:
    //   - raw API key:        ["token", apiKey]
    //   - access token (JWT): ["bearer", accessToken]
    // We mint short-lived access tokens server-side, so this is bearer.
    // Using "token" instead silently fails with HTTP 401 — sniffed from
    // @deepgram/sdk/dist/esm/CustomClient.mjs#getWebSocketOptions.
    const nextSocket = new WebSocket(buildSocketUrl(), ["bearer", token]);
    nextSocket.binaryType = "arraybuffer";

    await new Promise<void>((resolve, reject) => {
      const onOpen = () => {
        nextSocket.removeEventListener("error", onError);
        resolve();
      };
      const onError = () => {
        nextSocket.removeEventListener("open", onOpen);
        reject(new Error("Deepgram WebSocket failed to open"));
      };
      nextSocket.addEventListener("open", onOpen, { once: true });
      nextSocket.addEventListener("error", onError, { once: true });
    });

    if (isCancelled()) {
      try {
        nextSocket.close();
      } catch {
        // already closing
      }
      return;
    }

    nextSocket.addEventListener("message", (e) => {
      const event = parseTranscriptMessage(e.data);
      if (event) handlers.onTranscript(event);
    });

    nextSocket.addEventListener("close", () => {
      if (socket !== nextSocket) return;
      if (stopped) return;
      clearStabilityTimer();
      handlers.onStatusChange("reconnecting");
      socket = null;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // already stopped — common during rotation
        }
      }
      recorder = null;
      // Hand off to the top-level retry loop so a failed open is
      // counted against the cap rather than dead-ending after one try.
      scheduleReconnect();
    });

    const mimeType = pickRecorderMimeType();
    // Fresh recorder per socket. MediaRecorder emits the container
    // header on its first chunk and only references it from later
    // chunks — reusing a recorder across a socket rotation would
    // hand the new socket a payload it can't decode.
    const nextRecorder = new MediaRecorder(stream, { mimeType });
    nextRecorder.ondataavailable = (e) => {
      if (
        e.data.size > 0 &&
        nextSocket.readyState === WebSocket.OPEN &&
        !stopped
      ) {
        nextSocket.send(e.data);
      }
    };

    nextRecorder.start(CHUNK_MS);
    socket = nextSocket;
    recorder = nextRecorder;
    // Stability gate: only reset the retry cap after the connection
    // has held for STABILITY_WINDOW_MS. Guarded against rotation —
    // a drop within the window keeps the existing attempt count intact
    // so flap loops still trip MAX_RECONNECT_ATTEMPTS.
    clearStabilityTimer();
    stabilityTimer = setTimeout(() => {
      stabilityTimer = null;
      if (socket === nextSocket && !stopped) {
        reconnectAttempts = 0;
      }
    }, STABILITY_WINDOW_MS);
    handlers.onStatusChange("listening");
  };

  // Top-level retry loop. Both the initial open path and the close-
  // driven reconnect path funnel through here so every failed open
  // increments reconnectAttempts exactly once.
  const scheduleReconnect = () => {
    if (stopped) return;
    void (async () => {
      while (!stopped) {
        reconnectAttempts += 1;
        if (reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
          handlers.onError(
            `Lost connection after ${MAX_RECONNECT_ATTEMPTS} reconnect attempts`,
          );
          handlers.onStatusChange("closed");
          return;
        }
        const backoff =
          RETRY_BACKOFFS_MS[
            Math.min(reconnectAttempts - 1, RETRY_BACKOFFS_MS.length - 1)
          ];
        await new Promise((r) => setTimeout(r, backoff));
        if (stopped) return;
        try {
          await openConnection();
          return; // success — stability timer will reset the counter
        } catch {
          // loop and try again (or exhaust the cap)
        }
      }
    })();
  };

  try {
    await openConnection();
  } catch (err) {
    clearStabilityTimer();
    stream.getTracks().forEach((t) => t.stop());
    throw err;
  }

  return {
    stop: async () => {
      stopped = true;
      tearDownConnection();
      stream.getTracks().forEach((t) => t.stop());
      handlers.onStatusChange("closed");
    },
  };
}

/**
 * Parses a Deepgram WS message into a TranscriptEvent. Returns null for
 * non-Results messages, malformed JSON, or empty transcripts.
 */
export function parseTranscriptMessage(raw: unknown): TranscriptEvent | null {
  if (typeof raw !== "string") return null;
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isResultsMessage(msg)) return null;
  const text = msg.channel.alternatives[0]?.transcript;
  if (typeof text !== "string" || text.length === 0) return null;
  return { text, isFinal: msg.is_final === true };
}

type ResultsMessage = {
  type: "Results";
  is_final?: boolean;
  channel: { alternatives: { transcript: string }[] };
};

function isResultsMessage(value: unknown): value is ResultsMessage {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.type !== "Results") return false;
  const channel = v.channel as Record<string, unknown> | undefined;
  if (!channel || !Array.isArray(channel.alternatives)) return false;
  const first = channel.alternatives[0] as Record<string, unknown> | undefined;
  if (!first) return false;
  if (typeof first.transcript !== "string") return false;
  return true;
}
