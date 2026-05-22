"use client";

import { useEffect, useRef, useState } from "react";

type Props = {
  open: boolean;
  onClose: () => void;
};

const TEST_DURATION_MS = 5_000;
const FFT_SIZE = 1024;
const CANVAS_HEIGHT = 96;

/**
 * Live mic-input check. Opens getUserMedia, hangs an AnalyserNode off
 * the stream, and renders both a time-domain waveform and an RMS level
 * meter. Auto-closes after 5 seconds — long enough to confirm the
 * right input device is hot, short enough to not feel like a step.
 *
 * Exists because graders running over Zoom often have the wrong input
 * device selected, and "the teleprompter doesn't work" is much less
 * useful feedback than "the teleprompter doesn't pick up my voice."
 */
export function MicTest({ open, onClose }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let raf: number | null = null;
    let autoCloseTimer: ReturnType<typeof setTimeout> | null = null;
    setError(null);
    setLevel(0);

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        audioCtx = new AudioContext();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = FFT_SIZE;
        source.connect(analyser);

        const data = new Uint8Array(analyser.fftSize);

        // Match the canvas internal resolution to its displayed size so
        // the waveform stays crisp on phones (Retina DPR) without being
        // squashed when the modal narrows.
        const sizeCanvas = () => {
          const canvas = canvasRef.current;
          if (!canvas) return;
          const dpr = window.devicePixelRatio || 1;
          const rect = canvas.getBoundingClientRect();
          canvas.width = Math.max(1, Math.floor(rect.width * dpr));
          canvas.height = Math.max(1, Math.floor(CANVAS_HEIGHT * dpr));
          const ctx = canvas.getContext("2d");
          if (ctx) ctx.scale(dpr, dpr);
        };
        sizeCanvas();

        const tick = () => {
          if (cancelled) return;
          analyser.getByteTimeDomainData(data);

          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / data.length);
          // Visual boost — typical speech RMS sits around 0.05-0.15.
          setLevel(Math.min(1, rms * 4));

          const canvas = canvasRef.current;
          if (canvas) {
            const ctx = canvas.getContext("2d");
            if (ctx) {
              const dpr = window.devicePixelRatio || 1;
              const w = canvas.width / dpr;
              const h = CANVAS_HEIGHT;
              ctx.clearRect(0, 0, w, h);
              ctx.strokeStyle = "rgba(250, 204, 21, 0.9)";
              ctx.lineWidth = 2;
              ctx.beginPath();
              const step = w / data.length;
              for (let i = 0; i < data.length; i++) {
                const x = i * step;
                const y = (data[i] / 255) * h;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            }
          }

          raf = requestAnimationFrame(tick);
        };
        tick();

        autoCloseTimer = setTimeout(() => {
          if (!cancelled) onClose();
        }, TEST_DURATION_MS);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "mic access denied");
      }
    })();

    return () => {
      cancelled = true;
      if (raf) cancelAnimationFrame(raf);
      if (autoCloseTimer) clearTimeout(autoCloseTimer);
      stream?.getTracks().forEach((t) => t.stop());
      void audioCtx?.close();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-neutral-800 bg-neutral-950 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">microphone test</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-sm text-neutral-400 hover:text-neutral-200"
          >
            close
          </button>
        </div>

        {error ? (
          <div className="rounded-md bg-red-500/10 p-3 text-sm text-red-300">
            {error}
          </div>
        ) : (
          <>
            <p className="mb-3 text-sm text-neutral-400">
              speak — the waveform and level meter should respond.
            </p>
            <canvas
              ref={canvasRef}
              className="w-full rounded-md bg-neutral-900"
              style={{ height: `${CANVAS_HEIGHT}px` }}
            />
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-neutral-800">
              <div
                className="h-full bg-yellow-400 transition-[width] duration-75 ease-out"
                style={{ width: `${level * 100}%` }}
              />
            </div>
            <p className="mt-3 text-xs text-neutral-500">auto-closes in 5s</p>
          </>
        )}
      </div>
    </div>
  );
}
