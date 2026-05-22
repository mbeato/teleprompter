# AI Teleprompter — Design Spec

**Take-home:** build a web teleprompter that auto-scrolls based on what the user is reading aloud. Handles off-script speech (ad-libs, skips, rephrasing, mispronunciation) and feels low-latency (upcoming text always visible at normal speaking pace).

Evaluation priorities (from the prompt, in order): **going-off-script robustness**, **latency**, then everything else works as expected.

---

## Stack

- **Next.js 15** (App Router) + **TypeScript** + **Tailwind v4**
- **Deepgram** streaming STT — `nova-3` model, WebSocket via `@deepgram/sdk`, interim results enabled
- **Vitest** for alignment algorithm tests
- **shadcn/ui** for textarea + button only (don't over-rely)
- No database, no auth, no persistence

Token-minting via a Next.js API route so the Deepgram key never ships to the client.

---

## User Flow

1. Land on page → see a large textarea + "Read back Script" button
2. User pastes/types script, clicks button
3. View transitions to teleprompter mode: 4 lines of large text, ~5 words per line
4. Mic permission requested, Deepgram WebSocket opens
5. User reads aloud → words light up as the cursor advances → page smooth-scrolls so the current word stays on line 2 of 4
6. "Back" button to return to editor

---

## Architecture

Three logical units, each with a clear contract:

### 1. `lib/alignment.ts` — pure function, the brain

```ts
type Word = { text: string; normalized: string; index: number };

type AlignmentResult = {
  cursor: number;          // next expected script word index
  confidence: number;      // 0..1, how well recent transcript aligned
  matchedRange: [number, number] | null;  // for debug overlay
};

function alignTranscript(
  transcriptTokens: string[],   // recent ~10 words from Deepgram (interim+final merged)
  script: Word[],
  prevCursor: number,
): AlignmentResult;
```

Pure, deterministic, testable in isolation. No DOM, no network. Imported by the teleprompter component.

### 2. `lib/deepgram-client.ts` — WebSocket wrapper

Opens connection, streams mic audio, emits a typed `onTranscript({ words, isFinal })` callback. Hides reconnect / cleanup details from the component. Mints token via `/api/deepgram-token`.

### 3. `components/Teleprompter.tsx` — owns state, renders UI

Holds `cursor: number`, calls `alignTranscript` on each Deepgram callback, scrolls and re-renders. Pure view logic + one effect for the mic stream.

`components/ScriptInput.tsx` is trivial — textarea + button + onSubmit callback.

`app/page.tsx` toggles between input and teleprompter mode in local state.

---

## The Alignment Algorithm

This is the core of the project. Standard real-time forced-alignment approach with three layers.

### Layer 1: Normalization

Before alignment, normalize both script and transcript words:
- Lowercase, strip punctuation
- Collapse contractions (`don't` → `dont`)
- Simple phonetic key — a small custom function (not full metaphone) that maps:
  - `their / there / they're` → same key
  - `to / too / two` → same key
  - `your / you're` → same key
  - Drops silent letters (e.g. `knight` → `nite`-ish)
  - Collapses double letters

Each word stores both `normalized` (lowercase+stripped) and `phoneticKey`. Match function checks normalized first (cheap), then phonetic (handles mispronunciation/homophones).

### Layer 2: Local sequence alignment (Smith-Waterman variant)

For each Deepgram callback:

1. Take the last **10 transcript words** (sliding window over recent speech)
2. Search a script window `[cursor, cursor + 30]` — only look ahead, never behind (cursor only moves forward)
3. Build a scoring matrix (10 × 30 = 300 cells, <1ms):
   - **Match** (exact normalized): +2
   - **Phonetic match**: +1.5
   - **Mismatch**: -1
   - **Gap in script** (user skipped a word): -1 in default mode (matches MISMATCH so skipping ≥2 words to chase a distant exact match no longer pays off); -0.5 in re-entry mode where larger skips are expected
   - **Gap in transcript** (user ad-libbed): -0.5
4. Find best-scoring local alignment that ends at or near the right edge of the transcript window (we want the most *recent* alignment, not the best historical one)
5. Compute confidence = `score / max_possible_score` for the matched region
6. If `confidence > 0.5` and matched range advances cursor → update cursor to position **after the last matched script word**
7. Else hold cursor (user is off-script or transcript is noisy)

### Layer 3: Re-entry detection

When cursor hasn't advanced for >5 transcribed words:
- Expand search window to `[cursor, cursor + 100]` (look much further ahead)
- Lower confidence threshold to 0.4
- If a strong forward match is found, jump cursor forward (user skipped a section, e.g. dropped a sentence)
- If still no match after another 10 words, user is fully off-script — cursor stays put, but the next legitimate match anywhere ahead will re-anchor

This handles the spec's hardest case: user goes off-script for a paragraph, then rejoins.

### Latency strategy

- **Use Deepgram interim results**, not just finals. Re-run alignment on every interim update. Cursor advances ~300ms after speech vs ~1s waiting for finals.
- Alignment runs synchronously in the main thread — the 10×30 grid is fast enough that a Web Worker is overkill (premature optimization to flag, not implement).
- Debounce re-render only the smooth-scroll, not the cursor calculation.

---

## UI / Rendering

### Layout

- Full-viewport teleprompter view, black background, white text
- Font: large (~5rem), wide line-height (~1.4)
- Words wrap naturally — CSS controls width so ~5 words fit per line
- Container shows ~4 lines tall; older lines scroll off the top
- Smooth-scroll the container so the **current word always sits on line 2** (one line of read-ahead context above, two lines of upcoming below)

### Word states

| State | Style |
|-------|-------|
| past (index < cursor) | `opacity-30` |
| current (index === cursor) | `opacity-100` + subtle highlight (e.g. yellow underline or background tint) |
| upcoming (index > cursor) | `opacity-100` |

### Debug overlay (`?debug=1`)

Small floating panel showing:
- Cursor index / total words
- Last alignment confidence
- Last 10 transcript tokens
- Matched script range
- Deepgram connection status

Useful for the interview discussion ("here's how I verified it's working").

---

## Testing Strategy

Vitest tests on `lib/alignment.ts` — this is where bugs hide and where the off-script handling lives. Test cases:

1. **Perfect read** — transcript matches script exactly → cursor advances monotonically
2. **Ad-lib insertion** — `[hello, world]` script, `[hello, um, world]` transcript → cursor reaches `world`
3. **Skipped word** — script `[the quick brown fox]`, transcript `[the brown fox]` → cursor reaches end
4. **Rephrasing** — script `[i went to the store]`, transcript `[i headed to the shop]` → cursor advances on the matched anchors (`to`, `the`) even through rephrasing
5. **Mispronunciation / homophone** — script `[their house]`, transcript `[there house]` → matches via phonetic layer
6. **Full off-script paragraph then re-entry** — transcript wanders for 30 words then says a phrase from later in the script → cursor jumps forward
7. **Silence / empty transcript** — cursor holds
8. **Repeated word** — script `[buffalo buffalo buffalo]`, transcript `[buffalo buffalo]` → cursor doesn't over-advance

No need to test the React component visually — wire it up by hand and verify with debug overlay during dev.

---

## File Structure

```
~/teleprompter/
├── app/
│   ├── layout.tsx
│   ├── page.tsx                   # toggles input <-> teleprompter
│   ├── globals.css
│   └── api/
│       └── deepgram-token/
│           └── route.ts            # mints short-lived Deepgram key
├── components/
│   ├── ScriptInput.tsx
│   ├── Teleprompter.tsx
│   └── DebugOverlay.tsx
├── lib/
│   ├── alignment.ts                # Smith-Waterman + re-entry
│   ├── normalize.ts                # phonetic key + lowercase/strip
│   ├── tokenize.ts                 # script string -> Word[]
│   └── deepgram-client.ts          # WebSocket wrapper
├── lib/__tests__/
│   ├── alignment.test.ts
│   └── normalize.test.ts
├── .env.local                      # DEEPGRAM_API_KEY
├── package.json
├── tsconfig.json
├── tailwind.config.ts
├── vitest.config.ts
├── README.md                       # setup + design summary
└── SPEC.md                         # this file
```

---

## README contents (for graders)

- Setup: `pnpm install`, set `DEEPGRAM_API_KEY` in `.env.local`, `pnpm dev`
- How the algorithm handles off-script (3 paragraphs)
- How to enable debug overlay (`?debug=1`)
- Known limitations + what I'd improve with more time

---

## Out of Scope

- User accounts, persistence, sharing
- Recording / playback of the session
- Custom fonts, themes, speed controls
- Mobile-specific layout (works in mobile browser but not optimized)
- Multi-language (English only — Deepgram default)
- Auth on the token endpoint (it's a take-home; document it as a deploy-time concern)

---

## Risks & Mitigations

| Risk | Mitigation |
|------|-----------|
| Alignment too aggressive — cursor jumps forward on weak matches | Confidence threshold + require advancing cursor only when score per matched word > 1.0 |
| Alignment too conservative — cursor lags on minor rephrasing | Phonetic layer + gap penalties tuned via test cases |
| Deepgram interim results flicker the cursor backward | Cursor is monotonic-only (max of new alignment + current) |
| Mic permission denied / Deepgram down | Show clear error state, graceful fallback to manual scroll? — flag in README, don't build |
| Audio context not resumed (Chrome autoplay policy) | Mic capture happens on button click, which is a user gesture → fine |

---

## Open Questions

None at spec-write time. Will surface during implementation if alignment needs tuning beyond what the test cases reveal.
