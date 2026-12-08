"use client";

import type { Dispatch, SetStateAction } from "react";
import type { DesktopGridDensity, StageLayoutMode } from "./MeetingRoomView";
import { Video, VideoOff, Check, ChevronUp } from "lucide-react";
import { type LocalDeviceOption } from "./roomShared";

export interface CameraControlProps {
  isCameraOff: boolean;
  videoInputs: LocalDeviceOption[];
  selectedCamId: string;
  openDeviceMenu: null | "mic" | "camera";
  setOpenDeviceMenu: Dispatch<SetStateAction<null | "mic" | "camera">>;
  desktopGridDensity: DesktopGridDensity;
  setDesktopGridDensity: Dispatch<SetStateAction<DesktopGridDensity>>;
  setGalleryPage: Dispatch<SetStateAction<number>>;
  layoutMode: StageLayoutMode;
  setLayoutMode: Dispatch<SetStateAction<StageLayoutMode>>;
  setPinnedParticipantId: Dispatch<SetStateAction<string | null>>;
  setShowReactionBar: Dispatch<SetStateAction<boolean>>;
  setShowMoreMenu: Dispatch<SetStateAction<boolean>>;
  showToast: (msg: string, isExternalEvent?: boolean) => void;
  refreshMediaDevices: () => void | Promise<void>;
  handleToggleCamera: () => void | Promise<void>;
  handleSelectCameraDevice: (deviceId: string) => void | Promise<void>;
}

/** Botão dividido de câmera + menu de câmera e densidade da grade (barra desktop). */
export function CameraControl({
  isCameraOff,
  videoInputs,
  selectedCamId,
  openDeviceMenu,
  setOpenDeviceMenu,
  desktopGridDensity,
  setDesktopGridDensity,
  setGalleryPage,
  layoutMode,
  setLayoutMode,
  setPinnedParticipantId,
  setShowReactionBar,
  setShowMoreMenu,
  showToast,
  refreshMediaDevices,
  handleToggleCamera,
  handleSelectCameraDevice,
}: CameraControlProps) {
  return (
    <>
          {/* 2. Split Camera + Layout Density */}
          <div className="relative flex items-center bg-white/[0.04] rounded-2xl h-11 p-1 ring-1 ring-white/[0.07]">
            <button
              type="button"
              onClick={() => {
                refreshMediaDevices();
                setShowReactionBar(false);
                setShowMoreMenu(false);
                setOpenDeviceMenu((m) => (m === "camera" ? null : "camera"));
              }}
              title="Selecionar câmera e layout de mosaico"
              aria-label="Opções de câmera e layout"
              className="px-1.5 h-full rounded-l-xl hover:bg-white/10 text-slate-300 flex items-center cursor-pointer"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleCamera}
              aria-pressed={!isCameraOff}
              aria-label={
                isCameraOff
                  ? "Ativar câmera (Alt+V)"
                  : "Desativar câmera (Alt+V)"
              }
              title={
                isCameraOff
                  ? "Ativar câmera (Alt+V)"
                  : "Desligar câmera (Alt+V)"
              }
              className={`h-9 px-3 rounded-xl flex items-center gap-1.5 text-xs font-bold transition-colors cursor-pointer ${
                isCameraOff
                  ? "bg-slate-700 hover:bg-slate-600 text-white ring-1 ring-white/25"
                  : "bg-emerald-500 hover:bg-emerald-400 text-slate-950"
              }`}
            >
              {isCameraOff ? (
                <VideoOff className="w-4 h-4" />
              ) : (
                <Video className="w-4 h-4" />
              )}
              <span className="hidden xl:inline">
                {isCameraOff ? "Sem Vídeo" : "Vídeo"}
              </span>
            </button>

            {openDeviceMenu === "camera" && (
              <div className="absolute bottom-14 left-0 w-76 bg-[#10141D] ring-1 ring-white/15 rounded-2xl p-3.5 shadow-2xl z-50 text-xs space-y-3">
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-slate-400 px-1">
                    Câmeras conectadas ({videoInputs.length || 1})
                  </div>
                  {videoInputs.length === 0 ? (
                    <div className="px-2 py-1.5 text-slate-300">
                      Ative a câmera para listar dispositivos
                    </div>
                  ) : (
                    videoInputs.map((c) => (
                      <button
                        key={c.deviceId}
                        type="button"
                        onClick={() => handleSelectCameraDevice(c.deviceId)}
                        className={`w-full text-left px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 cursor-pointer ${
                          selectedCamId === c.deviceId
                            ? "bg-emerald-500/20 text-emerald-300 font-semibold"
                            : "hover:bg-white/10 text-white"
                        }`}
                      >
                        <span className="truncate">{c.label}</span>
                        {selectedCamId === c.deviceId && (
                          <Check className="w-3.5 h-3.5 shrink-0" />
                        )}
                      </button>
                    ))
                  )}
                </div>

                <div className="border-t border-white/10 pt-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-400 px-1">
                    Densidade do mosaico
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([4, 9, 16] as DesktopGridDensity[]).map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => {
                          setDesktopGridDensity(num);
                          setGalleryPage(0);
                          setLayoutMode("auto");
                          setPinnedParticipantId(null);
                          setOpenDeviceMenu(null);
                          showToast(`Mosaico ajustado para até ${num} vídeos`);
                        }}
                        className={`py-1.5 rounded-lg font-semibold cursor-pointer ${
                          desktopGridDensity === num &&
                          layoutMode !== "spotlight"
                            ? "bg-emerald-500 text-slate-950"
                            : "bg-[#080A0F] text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        {num} vídeos
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
    </>
  );
}
