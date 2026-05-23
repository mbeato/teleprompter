# AI Teleprompter

A web teleprompter that scrolls itself as you read the script aloud. Tolerates
ad-libs, skipped words, mispronunciation, and homophones — and recovers if you
go off-script entirely and rejoin further down.

Take-home project. Stack: Next.js 15 · React 19 · TypeScript · Tailwind v4 ·
Deepgram (streaming STT) · Vitest.

---

## Quick start

**Prereqs:** Node 20+ and a [Deepgram API key](https://console.deepgram.com/)
(free tier is more than enough for a demo).

```bash
git clone https://github.com/mbeato/teleprompter.git
cd teleprompter
npm install

cp .env.example .env.local
# Open .env.local and paste your Deepgram key as DEEPGRAM_API_KEY=...

npm run dev
```

Open <http://localhost:3000>. Chrome or Safari recommended (any browser with
`getUserMedia` + `MediaRecorder` works; iOS Safari falls back to MP4/AAC
automatically).

## Using it

1. Paste a script into the textarea, or click **load sample script** (clean
   passage) or **load stress test** (lighthouse passage with intentionally
   repeated phrases — exercises the alignment's keeper-bug guard).
2. Click **Read back Script →**.
3. Grant microphone permission.
4. Start reading aloud at a normal pace. The page should scroll itself to keep
   the next few words always visible.

Append `?debug=1` to the URL to surface a small overlay showing the engine's
internal state (cursor position, alignment confidence, matched script range,
recent transcript tokens, connection status).

## How it works (60-second version)

```
mic → MediaRecorder (WebM/Opus, 50ms chunks)
    → WebSocket → Deepgram nova-2
    → interim transcript (~1Hz batched server-side)
    → Smith-Waterman alignment vs forward script window
    → monotonic cursor advance
    → row-quantized eased scroll
```

The interesting bits live in three files:

- **`lib/alignment.ts`** — pure-function Smith-Waterman local DP between the
  last ~12 transcript tokens and a 20-word forward window of the script
  (exactly the visible reading surface — the reader can only ever be saying
  words they can see). Re-entry mode keeps the same window but loosens the
  matching policy: lower confidence floor, cheaper script-word skips, weaker
  positional bias, with a stricter min-matched count so the looser policy
  can't commit on a coincidental two-word hit. Per-cell positional bias keeps
  the cursor anchored near the read position so a coincidental phrase repeat
  further down the script can't pull it away.
- **`lib/deepgram-client.ts`** — Deepgram WebSocket wrapper. Mints short-lived
  access tokens server-side (so the API key never ships to the browser),
  rotates sockets transparently on TTL expiry, spawns a fresh `MediaRecorder`
  per socket (the WebM container header is in chunk #0 only).
- **`lib/use-teleprompter-engine.ts`** — React hook that wires the above
  together. Identical-interim debounce, time-based re-entry trigger (2.5s of
  no progress widens the alignment window), monotonic cursor.

Deep dive in [`SPEC.md`](./SPEC.md).

## Project scripts

```bash
npm run dev         # next dev (port 3000, falls back to 3002 etc.)
npm run build       # next build
npm run start       # production server
npm test            # vitest run (62 tests, sub-second)
npm run typecheck   # tsc --noEmit
```

## Project layout

```
app/
  page.tsx                      input view ↔ teleprompter view toggle
  api/deepgram-token/route.ts   server-side token mint (rate-limited per IP)
components/
  ScriptInput.tsx               textarea + sample buttons
  Teleprompter.tsx              reading surface + scroll loop
  DebugOverlay.tsx              ?debug=1 overlay
lib/
  alignment.ts                  Smith-Waterman aligner
  deepgram-client.ts            WS session wrapper
  use-teleprompter-engine.ts    React hook gluing it all together
  tokenize.ts                   script → Word[] tokens
  normalize.ts                  cheap exact-match + phonetic-key normalizer
  rate-limit.ts                 token endpoint rate limiter
```

## Known limitations

- **Latency floor ≈ 1s.** Deepgram batches interim transcripts server-side at
  roughly 1Hz regardless of how often we send audio. If sub-second cursor
  movement matters, the swap is to a lower-latency provider (AssemblyAI
  Universal-Streaming claims ~300ms) — the alignment + scroll layers are
  provider-agnostic and would carry over.
- **Terminal errors require a manual back-and-retry.** Mic-denied or repeated
  reconnect failure shows an error badge but doesn't offer an in-place retry.
- **iOS Safari fallback is plumbed but not device-tested.** `MediaRecorder`
  probes for `audio/mp4;codecs=mp4a.40.5` when WebM isn't supported; verified
  in code path, not on hardware.
- **Per-IP rate limit on the token endpoint** (10/min) is in-memory and
  single-process — fine for local dev, swap for Upstash/Redis before deploying
  behind a load balancer.
