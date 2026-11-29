"use client";

import React, { useEffect, useState, memo } from "react";

interface VoiceMeterDotProps {
  stream: MediaStream | null | undefined;
  isMuted: boolean;
}

/**
 * Medidor de voz isolado em seu próprio subcomponente memorizado para evitar
 * re-renderizações da árvore principal de vídeo enquanto o usuário fala.
 */
export const VoiceMeterDot = memo(function VoiceMeterDot({
  stream,
  isMuted,
}: VoiceMeterDotProps) {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (isMuted || !stream) {
      setLevel(0);
      return;
    }

    const audioTrack = stream
      .getAudioTracks()
      .find((t) => t.readyState === "live" && t.enabled);
    if (!audioTrack || typeof window === "undefined") {
      setLevel(0);
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    let closed = false;
    let ctx: AudioContext | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    try {
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      timer = setInterval(() => {
        if (closed) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length;
        setLevel(Math.min(100, Math.round((avg / 90) * 100)));
      }, 90);
    } catch {
      // ignore
    }

    return () => {
      closed = true;
      if (timer) clearInterval(timer);
      if (ctx) ctx.close().catch(() => {});
    };
  }, [stream, isMuted]);

  if (isMuted) return null;

  return (
    <span
      aria-hidden="true"
      className="inline-flex items-end gap-0.5 h-3 px-1"
      title="Nível do microfone"
    >
      {[22, 48, 76].map((threshold, idx) => (
        <span
          key={idx}
          className={`w-0.5 rounded-full transition-all duration-75 ${
            level >= threshold ? "bg-teal-400" : "bg-white/30"
          }`}
          style={{ height: `${(idx + 1) * 33}%` }}
        />
      ))}
    </span>
  );
});
