"use client";

import { useState, useEffect, useCallback } from "react";

export interface MediaDeviceOption {
  deviceId: string;
  label: string;
  kind: "audioinput" | "videoinput" | "audiooutput";
}

export interface PreferredMediaDevices {
  audioInputId: string;
  videoInputId: string;
  audioOutputId: string;
}

const STORAGE_DEVICES_KEY = "freeting_preferred_devices_v1";

function loadSavedDevices(): PreferredMediaDevices {
  if (typeof window === "undefined") {
    return { audioInputId: "", videoInputId: "", audioOutputId: "" };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_DEVICES_KEY);
    if (!raw) return { audioInputId: "", videoInputId: "", audioOutputId: "" };
    const parsed = JSON.parse(raw) as Partial<PreferredMediaDevices>;
    return {
      audioInputId: typeof parsed.audioInputId === "string" ? parsed.audioInputId : "",
      videoInputId: typeof parsed.videoInputId === "string" ? parsed.videoInputId : "",
      audioOutputId: typeof parsed.audioOutputId === "string" ? parsed.audioOutputId : "",
    };
  } catch {
    return { audioInputId: "", videoInputId: "", audioOutputId: "" };
  }
}

export async function applyAudioSinkId(
  element: HTMLMediaElement | null | undefined,
  sinkId: string
): Promise<void> {
  if (!element || !sinkId) return;
  const mediaWithSink = element as HTMLMediaElement & {
    setSinkId?: (id: string) => Promise<void>;
  };
  if (typeof mediaWithSink.setSinkId === "function") {
    try {
      await mediaWithSink.setSinkId(sinkId);
    } catch {
      // Alguns navegadores exigem interação prévia ou não suportam troca de saída
    }
  }
}

export async function playSpeakerTestChime(sinkId?: string): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return false;

    const ctx = new AudioCtx() as AudioContext & {
      setSinkId?: (id: string) => Promise<void>;
    };
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    if (sinkId && typeof ctx.setSinkId === "function") {
      await ctx.setSinkId(sinkId).catch(() => {});
    }

    const notes = [523.25, 659.25, 783.99]; // Acorde Dó Maior suave (C5 - E5 - G5)
    const now = ctx.currentTime;

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.12);
      gain.gain.setValueAtTime(0.001, now + idx * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.12 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.12 + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.12);
      osc.stop(now + idx * 0.12 + 0.38);
    });

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 900);
    return true;
  } catch {
    return false;
  }
}

export function useMediaDevicesCatalog() {
  const [microphones, setMicrophones] = useState<MediaDeviceOption[]>([]);
  const [cameras, setCameras] = useState<MediaDeviceOption[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceOption[]>([]);
  const [selected, setSelected] = useState<PreferredMediaDevices>(() =>
    loadSavedDevices()
  );

  const refreshDevices = useCallback(async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.enumerateDevices !== "function"
    ) {
      return;
    }

    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const mics: MediaDeviceOption[] = [];
      const cams: MediaDeviceOption[] = [];
      const outs: MediaDeviceOption[] = [];

      list.forEach((dev, idx) => {
        if (!dev.deviceId) return;
        if (dev.kind === "audioinput") {
          mics.push({
            deviceId: dev.deviceId,
            label: dev.label || `Microfone ${mics.length + 1}`,
            kind: "audioinput",
          });
        } else if (dev.kind === "videoinput") {
          cams.push({
            deviceId: dev.deviceId,
            label: dev.label || `Câmera ${cams.length + 1}`,
            kind: "videoinput",
          });
        } else if (dev.kind === "audiooutput") {
          outs.push({
            deviceId: dev.deviceId,
            label: dev.label || `Saída de áudio ${idx + 1}`,
            kind: "audiooutput",
          });
        }
      });

      setMicrophones(mics);
      setCameras(cams);
      setSpeakers(outs);
    } catch {
      // ignore permission-pending state
    }
  }, []);

  useEffect(() => {
    void refreshDevices();
    if (
      typeof navigator !== "undefined" &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.addEventListener === "function"
    ) {
      navigator.mediaDevices.addEventListener("devicechange", refreshDevices);
      return () => {
        navigator.mediaDevices.removeEventListener(
          "devicechange",
          refreshDevices
        );
      };
    }
  }, [refreshDevices]);

  const updateSelectedDevice = useCallback(
    (patch: Partial<PreferredMediaDevices>) => {
      setSelected((prev) => {
        const next = { ...prev, ...patch };
        try {
          window.localStorage.setItem(STORAGE_DEVICES_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );

  return {
    microphones,
    cameras,
    speakers,
    selectedDevices: selected,
    updateSelectedDevice,
    refreshDevices,
  };
}
