"use client";

import { useState, useEffect, memo } from "react";
import { Pause, Play, Square } from "lucide-react";
import { UnlimitedRecordingSession, formatUnlimitedDuration, getEffectiveRecordingDurationMs } from "@/domain/unlimitedRecorder";

/**
 * Isolated Header Clock: ticks independently so the video stage never re-renders on clock updates.
 */
export const LiveHeaderClock = memo(function LiveHeaderClock() {
  const [text, setText] = useState(() =>
    new Date().toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    })
  );

  useEffect(() => {
    const update = () => {
      setText(
        new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        })
      );
    };
    update();
    const id = setInterval(update, 15000);
    return () => clearInterval(id);
  }, []);

  return (
    <span className="hidden sm:inline font-mono-tabular text-xs font-semibold text-slate-300">
      {text}
    </span>
  );
});

/**
 * Isolated Recording Pill Timer: only ticks 1s when an active recording session exists,
 * preventing 1Hz re-renders across the entire room and participant tiles.
 */
export const ActiveRecordingPill = memo(function ActiveRecordingPill({
  session,
  onPauseResume,
  onStop,
}: {
  session: UnlimitedRecordingSession;
  onPauseResume: () => void;
  onStop: () => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const durationSec = Math.floor(
    getEffectiveRecordingDurationMs(session, nowMs) / 1000
  );

  return (
    <div className="flex items-center gap-1.5 bg-rose-500/15 ring-1 ring-rose-400/40 text-rose-200 rounded-xl px-2.5 sm:px-3 py-1 font-mono-tabular text-[11px] sm:text-xs font-semibold shrink-0">
      <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
      <span>REC {formatUnlimitedDuration(durationSec, false)}</span>
      <button
        type="button"
        onClick={onPauseResume}
        title={
          session.state === "PAUSED" ? "Retomar gravação" : "Pausar gravação"
        }
        aria-label={
          session.state === "PAUSED" ? "Retomar gravação" : "Pausar gravação"
        }
        className="p-0.5 hover:text-white cursor-pointer"
      >
        {session.state === "PAUSED" ? (
          <Play className="w-3.5 h-3.5" />
        ) : (
          <Pause className="w-3.5 h-3.5" />
        )}
      </button>
      <button
        type="button"
        onClick={onStop}
        title="Parar e salvar gravação"
        aria-label="Parar e salvar gravação"
        className="p-0.5 hover:text-white cursor-pointer"
      >
        <Square className="w-3.5 h-3.5 fill-current" />
      </button>
    </div>
  );
});
