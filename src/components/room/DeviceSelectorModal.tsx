"use client";

import React, { useState, memo } from "react";
import { Mic, Camera, Volume2, X, RefreshCw, Play, Check } from "lucide-react";
import { DialogBehavior } from "../a11y/DialogBehavior";
import {
  MediaDeviceOption,
  PreferredMediaDevices,
  playSpeakerTestChime,
} from "@/hooks/useMediaDevicesCatalog";

interface DeviceSelectorModalProps {
  open: boolean;
  onClose: () => void;
  microphones: MediaDeviceOption[];
  cameras: MediaDeviceOption[];
  speakers: MediaDeviceOption[];
  selectedDevices: PreferredMediaDevices;
  onChangeDevice: (patch: Partial<PreferredMediaDevices>) => void;
  onRefreshDevices: () => Promise<void>;
  isDark?: boolean;
  isHC?: boolean;
}

export const DeviceSelectorModal = memo(function DeviceSelectorModal({
  open,
  onClose,
  microphones,
  cameras,
  speakers,
  selectedDevices,
  onChangeDevice,
  onRefreshDevices,
  isDark = true,
  isHC = false,
}: DeviceSelectorModalProps) {
  const [testingSpeaker, setTestingSpeaker] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  if (!open) return null;

  const cardClass = isHC
    ? "bg-black border-2 border-yellow-400 text-yellow-300"
    : isDark
      ? "bg-[#151A23] border border-white/10 text-slate-100"
      : "bg-white border border-slate-200 text-slate-900";

  const subtleClass = isHC
    ? "bg-black border border-yellow-400 text-yellow-300"
    : isDark
      ? "bg-[#1C222E] border border-white/10 text-slate-100"
      : "bg-slate-100 border border-slate-200 text-slate-900";

  const mutedClass = isHC
    ? "text-yellow-200"
    : isDark
      ? "text-slate-400"
      : "text-slate-500";

  const primaryBtnClass = isHC
    ? "bg-yellow-400 text-black font-bold hover:bg-yellow-300"
    : "bg-[#0F766E] text-white font-semibold hover:bg-[#115E59]";

  const handleRequestAndRefresh = async () => {
    setRefreshing(true);
    try {
      if (
        typeof navigator !== "undefined" &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === "function"
      ) {
        const temp = await navigator.mediaDevices
          .getUserMedia({ audio: true, video: true })
          .catch(() => null);
        temp?.getTracks().forEach((t) => t.stop());
      }
      await onRefreshDevices();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSpeakerTest = async () => {
    setTestingSpeaker(true);
    await playSpeakerTestChime(selectedDevices.audioOutputId || undefined);
    setTimeout(() => setTestingSpeaker(false), 850);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Configurações de áudio e vídeo"
      className="fixed inset-0 bg-black/65 flex items-end sm:items-center justify-center sm:p-4 z-50"
    >
      <DialogBehavior onClose={onClose} />
      <div
        className={`rounded-t-3xl sm:rounded-3xl max-w-lg w-full p-5 sm:p-6 safe-bottom-sheet shadow-2xl space-y-4 animate-sheet-up ${cardClass}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold">Dispositivos de Áudio e Vídeo</h3>
            <p className={`text-xs mt-0.5 ${mutedClass}`}>
              Escolha qual microfone, câmera e saída de áudio usar nas chamadas.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleRequestAndRefresh}
              title="Atualizar lista de dispositivos"
              className={`h-9 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${subtleClass}`}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
              <span>Detectar</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar configurações"
              className={`w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer ${subtleClass}`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="space-y-3.5 text-sm">
          {/* Microfone */}
          <div>
            <label className="flex items-center gap-2 text-xs font-semibold mb-1.5">
              <Mic className="w-4 h-4 text-[#0D9488]" />
              <span>Microfone (Entrada de Voz)</span>
            </label>
            <select
              value={selectedDevices.audioInputId}
              onChange={(e) => onChangeDevice({ audioInputId: e.target.value })}
              className={`w-full h-11 rounded-xl px-3 text-sm focus:outline-none ${subtleClass}`}
            >
              <option value="">Padrão do sistema</option>
              {microphones.map((m) => (
                <option key={m.deviceId} value={m.deviceId}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          {/* Câmera */}
          <div>
            <label className="flex items-center gap-2 text-xs font-semibold mb-1.5">
              <Camera className="w-4 h-4 text-[#0D9488]" />
              <span>Câmera de Vídeo</span>
            </label>
            <select
              value={selectedDevices.videoInputId}
              onChange={(e) => onChangeDevice({ videoInputId: e.target.value })}
              className={`w-full h-11 rounded-xl px-3 text-sm focus:outline-none ${subtleClass}`}
            >
              <option value="">Padrão do sistema (HD adaptativo)</option>
              {cameras.map((c) => (
                <option key={c.deviceId} value={c.deviceId}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          {/* Saída de Som */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="flex items-center gap-2 text-xs font-semibold">
                <Volume2 className="w-4 h-4 text-[#0D9488]" />
                <span>Alto-falante / Fone de Ouvido</span>
              </label>
              <button
                type="button"
                onClick={handleSpeakerTest}
                className="text-xs font-semibold text-[#0D9488] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                {testingSpeaker ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Tocando som...</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    <span>Testar alto-falante</span>
                  </>
                )}
              </button>
            </div>
            <select
              value={selectedDevices.audioOutputId}
              onChange={(e) =>
                onChangeDevice({ audioOutputId: e.target.value })
              }
              className={`w-full h-11 rounded-xl px-3 text-sm focus:outline-none ${subtleClass}`}
            >
              <option value="">Saída padrão do sistema</option>
              {speakers.map((s) => (
                <option key={s.deviceId} value={s.deviceId}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={onClose}
            className={`w-full sm:w-auto h-11 px-6 rounded-xl text-sm cursor-pointer ${primaryBtnClass}`}
          >
            Concluído
          </button>
        </div>
      </div>
    </div>
  );
});
