"use client";

import type { Dispatch, SetStateAction } from "react";
import { Mic, MicOff, Check, ChevronUp } from "lucide-react";
import { type LocalDeviceOption } from "./roomShared";

export interface MicControlProps {
  isMuted: boolean;
  micInputLevel: number;
  audioInputs: LocalDeviceOption[];
  audioOutputs: LocalDeviceOption[];
  selectedMicId: string;
  selectedSpeakerId: string;
  openDeviceMenu: null | "mic" | "camera";
  setOpenDeviceMenu: Dispatch<SetStateAction<null | "mic" | "camera">>;
  setShowReactionBar: Dispatch<SetStateAction<boolean>>;
  setShowMoreMenu: Dispatch<SetStateAction<boolean>>;
  refreshMediaDevices: () => void | Promise<void>;
  handleToggleMic: () => void | Promise<void>;
  handleSelectMicDevice: (deviceId: string) => void | Promise<void>;
  handleSelectSpeakerDevice: (deviceId: string) => void | Promise<void>;
}

/** Botão dividido de microfone + menu de microfone e alto-falante (barra desktop). */
export function MicControl({
  isMuted,
  micInputLevel,
  audioInputs,
  audioOutputs,
  selectedMicId,
  selectedSpeakerId,
  openDeviceMenu,
  setOpenDeviceMenu,
  setShowReactionBar,
  setShowMoreMenu,
  refreshMediaDevices,
  handleToggleMic,
  handleSelectMicDevice,
  handleSelectSpeakerDevice,
}: MicControlProps) {
  return (
    <>
          {/* 1. Split Microphone + Speaker Selector */}
          <div className="relative flex items-center bg-white/[0.04] rounded-2xl h-11 p-1 ring-1 ring-white/[0.07]">
            <button
              type="button"
              onClick={() => {
                refreshMediaDevices();
                setShowReactionBar(false);
                setShowMoreMenu(false);
                setOpenDeviceMenu((m) => (m === "mic" ? null : "mic"));
              }}
              title="Selecionar microfone e alto-falante"
              aria-label="Opções de microfone e saída de som"
              className="px-1.5 h-full rounded-l-xl hover:bg-white/10 text-slate-300 flex items-center cursor-pointer"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleMic}
              aria-pressed={!isMuted}
              aria-label={
                isMuted
                  ? "Ativar microfone (Alt+M)"
                  : "Desativar microfone (Alt+M)"
              }
              title={
                isMuted
                  ? "Ativar microfone (Alt+M)"
                  : "Silenciar microfone (Alt+M)"
              }
              className={`h-9 px-3 rounded-xl flex items-center gap-1.5 text-xs font-bold transition-colors cursor-pointer ${
                isMuted
                  ? "bg-slate-700 hover:bg-slate-600 text-white ring-1 ring-white/25"
                  : "bg-emerald-500 hover:bg-emerald-400 text-slate-950"
              }`}
            >
              {isMuted ? (
                <MicOff className="w-4 h-4" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
              <span className="hidden xl:inline">
                {isMuted ? "Mudo" : "Áudio"}
              </span>
            </button>

            {openDeviceMenu === "mic" && (
              <div className="absolute bottom-14 left-0 w-80 bg-[#10141D] ring-1 ring-white/15 rounded-2xl p-3.5 shadow-2xl z-50 text-xs space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-slate-400 font-semibold">
                    <span>Nível de entrada do microfone</span>
                    <span className="font-mono-tabular text-emerald-400">
                      {isMuted ? "Mudo" : `${micInputLevel}%`}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-[#080A0F] rounded-full overflow-hidden">
                    <div
                      style={{
                        width: `${isMuted ? 0 : Math.max(6, micInputLevel)}%`,
                      }}
                      className="h-full bg-emerald-400 transition-all duration-75"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-slate-400 px-1">
                    Microfones ({audioInputs.length || 1})
                  </div>
                  {audioInputs.length === 0 ? (
                    <div className="px-2 py-1.5 text-slate-300">
                      Ative o microfone para listar dispositivos
                    </div>
                  ) : (
                    audioInputs.map((m) => (
                      <button
                        key={m.deviceId}
                        type="button"
                        onClick={() => handleSelectMicDevice(m.deviceId)}
                        className={`w-full text-left px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 cursor-pointer ${
                          selectedMicId === m.deviceId
                            ? "bg-emerald-500/20 text-emerald-300 font-semibold"
                            : "hover:bg-white/10 text-white"
                        }`}
                      >
                        <span className="truncate">{m.label}</span>
                        {selectedMicId === m.deviceId && (
                          <Check className="w-3.5 h-3.5 shrink-0" />
                        )}
                      </button>
                    ))
                  )}
                </div>

                {audioOutputs.length > 0 && (
                  <div className="space-y-1 border-t border-white/10 pt-2">
                    <div className="text-[11px] font-semibold text-slate-400 px-1">
                      Saída de Som / Alto-falantes
                    </div>
                    {audioOutputs.map((s) => (
                      <button
                        key={s.deviceId}
                        type="button"
                        onClick={() => handleSelectSpeakerDevice(s.deviceId)}
                        className={`w-full text-left px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 cursor-pointer ${
                          selectedSpeakerId === s.deviceId
                            ? "bg-emerald-500/20 text-emerald-300 font-semibold"
                            : "hover:bg-white/10 text-white"
                        }`}
                      >
                        <span className="truncate">{s.label}</span>
                        {selectedSpeakerId === s.deviceId && (
                          <Check className="w-3.5 h-3.5 shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
    </>
  );
}
