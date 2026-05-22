"use client";

import { useState } from "react";
import { MicTest } from "./MicTest";

type Props = {
  onSubmit: (script: string) => void;
};

const SAMPLE_SCRIPT =
  "The lighthouse stood at the edge of the cliff, weathered by a hundred years of storms. " +
  "Every night the keeper climbed the spiral stairs to light the lamp. " +
  "He had done this for thirty years without missing a single night.\n\n" +
  "On a cold evening in November, a ship appeared on the horizon. " +
  "Its sails were torn and its hull rode low in the water. " +
  "The keeper watched through his telescope as the crew struggled against the wind.\n\n" +
  "He lit the lamp earlier than usual that night. " +
  "The beam swept across the dark water, cutting through the rain. " +
  "Slowly, the ship turned toward the safety of the harbor.\n\n" +
  "By morning the storm had passed. " +
  "The captain came ashore to thank the keeper, but the old man only smiled and said it was nothing. " +
  "He had simply done his job, the way he always did.";

export function ScriptInput({ onSubmit }: Props) {
  const [text, setText] = useState("");
  const [micTestOpen, setMicTestOpen] = useState(false);
  const trimmed = text.trim();

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-16">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">AI Teleprompter</h1>
        <p className="text-sm text-neutral-400">
          Paste a script below and read it aloud. The page scrolls itself
          to match your pace and tolerates ad-libs, rephrasing, and
          missed words.
        </p>
      </header>

      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Paste or type your script here…"
        className="min-h-[260px] w-full resize-y rounded-lg border border-neutral-800 bg-neutral-950 p-4 text-base leading-relaxed text-neutral-100 placeholder:text-neutral-600 focus:border-neutral-600 focus:outline-none"
        autoFocus
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setText(SAMPLE_SCRIPT)}
            className="text-sm text-neutral-400 underline-offset-4 hover:text-neutral-200 hover:underline"
          >
            load sample script
          </button>
          <button
            type="button"
            onClick={() => setMicTestOpen(true)}
            className="text-sm text-neutral-400 underline-offset-4 hover:text-neutral-200 hover:underline"
          >
            test mic
          </button>
        </div>

        <button
          type="button"
          onClick={() => onSubmit(trimmed)}
          disabled={!trimmed}
          className="rounded-lg bg-white px-5 py-2.5 text-sm font-medium text-neutral-900 transition-colors hover:bg-neutral-200 disabled:cursor-not-allowed disabled:bg-neutral-800 disabled:text-neutral-500"
        >
          Read back Script →
        </button>
      </div>

      <MicTest open={micTestOpen} onClose={() => setMicTestOpen(false)} />
    </div>
  );
}
