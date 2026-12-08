"use client";

import { useEffect, useRef, useCallback, memo } from "react";

/**
 * Always-mounted Remote Audio Renderer (decoupled from visual video tiles).
 * Guarantees uninterrupted voice audio even during pagination, spotlight, or low-data mode.
 */
export const RemoteAudioTrackPlayer = memo(function RemoteAudioTrackPlayer({
  stream,
  wakeTick,
  speakerDeviceId,
  onAutoplayBlocked,
  onAutoplayUnblocked,
}: {
  stream: MediaStream;
  wakeTick: number;
  speakerDeviceId: string;
  onAutoplayBlocked: () => void;
  onAutoplayUnblocked: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const attemptPlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !stream) return;

    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    el.muted = false;
    el.volume = 1.0;

    const sinkCapable = el as HTMLAudioElement & {
      setSinkId?: (sinkId: string) => Promise<void>;
    };
    if (speakerDeviceId && typeof sinkCapable.setSinkId === "function") {
      sinkCapable.setSinkId(speakerDeviceId).catch(() => {});
    }

    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise
        .then(() => {
          onAutoplayUnblocked();
        })
        .catch(() => {
          onAutoplayBlocked();
        });
    }
  }, [stream, speakerDeviceId, onAutoplayBlocked, onAutoplayUnblocked]);

  useEffect(() => {
    attemptPlay();
  }, [attemptPlay, wakeTick]);

  useEffect(() => {
    if (!stream) return;

    const handleTrackChange = () => {
      attemptPlay();
    };

    stream.addEventListener("addtrack", handleTrackChange);
    const audioTracks = stream.getAudioTracks();
    audioTracks.forEach((track) => {
      track.addEventListener("unmute", handleTrackChange);
    });

    const el = audioRef.current;
    const handleUnexpectedPause = () => {
      if (
        typeof document !== "undefined" &&
        !document.hidden &&
        stream.getAudioTracks().some((t) => t.readyState === "live")
      ) {
        setTimeout(() => {
          attemptPlay();
        }, 180);
      }
    };
    el?.addEventListener("pause", handleUnexpectedPause);

    return () => {
      stream.removeEventListener("addtrack", handleTrackChange);
      audioTracks.forEach((track) => {
        track.removeEventListener("unmute", handleTrackChange);
      });
      el?.removeEventListener("pause", handleUnexpectedPause);
    };
  }, [stream, attemptPlay]);

  return <audio ref={audioRef} autoPlay playsInline controls={false} />;
});

/**
 * Pure visual Remote Video Renderer (strictly muted so mobile browsers NEVER block video autoplay).
 */
export const RemoteVideoSurface = memo(function RemoteVideoSurface({
  stream,
  fitMode = "cover",
  zoomScale = 1,
}: {
  stream?: MediaStream | null;
  fitMode?: "cover" | "contain";
  zoomScale?: number;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !stream) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    el.muted = true;
    el.play().catch(() => {});
  }, [stream]);

  if (!stream) return null;

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      style={
        zoomScale > 1
          ? { transform: `scale(${zoomScale})`, transformOrigin: "center center" }
          : undefined
      }
      className={`w-full h-full transition-transform duration-200 ${
        fitMode === "contain" ? "object-contain bg-black" : "object-cover"
      }`}
    />
  );
});
