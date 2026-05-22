# AI Teleprompter

Take-home project. Web teleprompter that scrolls itself as you read the
script aloud and tolerates off-script speech.

See `SPEC.md` for the design.

## Setup

```bash
cp .env.example .env.local      # set DEEPGRAM_API_KEY
npm install
npm run dev
```

Open <http://localhost:3000>.

## Scripts

```bash
npm run dev         # next dev
npm run build       # next build
npm test            # vitest run
npm run typecheck   # tsc --noEmit
```
