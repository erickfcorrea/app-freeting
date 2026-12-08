"use client";

import { useEffect } from "react";

export interface RoomShortcutActions {
  toggleMic: () => void;
  toggleCamera: () => void;
  toggleScreenShare: () => void;
  /** Alt+R: inicia a gravação ou, se já estiver gravando, para e salva. */
  toggleRecording: () => void;
  toggleCaptions: () => void;
  toggleHandRaise: () => void;
  toggleShortcutsHelp: () => void;
}

/** Tecla (minúscula) com Alt -> ação. "?" sem Alt abre a ajuda de atalhos. */
const ALT_KEYS: Record<string, keyof RoomShortcutActions> = {
  m: "toggleMic",
  v: "toggleCamera",
  s: "toggleScreenShare",
  r: "toggleRecording",
  c: "toggleCaptions",
  h: "toggleHandRaise",
};

/** Decide qual ação um evento de teclado dispara (null = nenhuma). Pura, para testar. */
export function resolveRoomShortcut(e: {
  key: string;
  altKey: boolean;
  target: { tagName?: string; isContentEditable?: boolean } | null;
}): keyof RoomShortcutActions | null {
  const t = e.target;
  if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return null;
  if (e.altKey) return ALT_KEYS[e.key.toLowerCase()] ?? null;
  if (e.key === "?") return "toggleShortcutsHelp";
  return null;
}

/** Atalhos de teclado da sala (desligados na pré-entrada e enquanto se digita). */
export function useRoomShortcuts(enabled: boolean, actions: RoomShortcutActions) {
  const {
    toggleMic,
    toggleCamera,
    toggleScreenShare,
    toggleRecording,
    toggleCaptions,
    toggleHandRaise,
    toggleShortcutsHelp,
  } = actions;
  useEffect(() => {
    if (!enabled) return;
    const map: RoomShortcutActions = {
      toggleMic,
      toggleCamera,
      toggleScreenShare,
      toggleRecording,
      toggleCaptions,
      toggleHandRaise,
      toggleShortcutsHelp,
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const action = resolveRoomShortcut({
        key: e.key,
        altKey: e.altKey,
        target: e.target as HTMLElement | null,
      });
      if (!action) return;
      e.preventDefault();
      map[action]();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    enabled,
    toggleMic,
    toggleCamera,
    toggleScreenShare,
    toggleRecording,
    toggleCaptions,
    toggleHandRaise,
    toggleShortcutsHelp,
  ]);
}
