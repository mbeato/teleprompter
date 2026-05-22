"use client";

import { useState } from "react";
import { MicTest } from "./MicTest";

type Props = {
  onSubmit: (script: string) => void;
};

const SAMPLE_SCRIPT = "The river was wide and slow that afternoon, brown with silt from the rains upstream. Daniel untied the canoe and pushed off without checking his watch. He had three hours before sunset, maybe two before the wind shifted. The current carried him past the cypress grove, beyond an abandoned dock where his grandfather used to fish, and out toward the wider channel. He thought about what to tell his sister when he got home. The lawyer had been clear: sell the land or watch it slip into a tax auction. Neither option felt right. He let the paddle rest across his knees and listened to the cicadas instead. A heron lifted out of the reeds, slow and unhurried, and circled once before drifting downstream. He watched the bird go, then dipped his oar and turned the boat for shore.";

// Repeated bigrams ("the keeper" x3, "the ship" x2, "the lamp" x2) exercise the alignment positional-bias guard during manual smoke runs.
const STRESS_SCRIPT = "The keeper climbed the spiral stairs before dawn, lantern in hand. The lamp at the top had burned low overnight, and the keeper knew a ship was due past the headland by first light. He trimmed the wick, refilled the oil, and watched the lamp flare back to a steady glow. Out on the water, the ship rounded the point exactly when he expected, her sails dark against the gray sea. The keeper waited until she was safely past the rocks, then descended again. By the time the second ship appeared on the horizon, the keeper had already eaten breakfast and was back beside the lamp, ready for another long day.";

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
            onClick={() => setText(STRESS_SCRIPT)}
            className="text-sm text-neutral-400 underline-offset-4 hover:text-neutral-200 hover:underline"
          >
            load stress test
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
