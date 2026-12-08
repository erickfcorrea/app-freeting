"use client";

import type { Dispatch, SetStateAction } from "react";
import { X } from "lucide-react";
import { DialogBehavior } from "../a11y/DialogBehavior";
import { type LocalDeviceOption } from "./roomShared";

export interface MobileDeviceModalProps {
  isMuted: boolean;
  micInputLevel: number;
  audioInputs: LocalDeviceOption[];
  videoInputs: LocalDeviceOption[];
  selectedMicId: string;
  selectedCamId: string;
  showMobileDeviceModal: boolean;
  setShowMobileDeviceModal: Dispatch<SetStateAction<boolean>>;
  showToast: (msg: string, isExternalEvent?: boolean) => void;
  unlockAndNudgeRemoteAudio: () => void;
  handleSelectMicDevice: (deviceId: string) => void | Promise<void>;
  handleSelectCameraDevice: (deviceId: string) => void | Promise<void>;
}

/** Modal mobile para escolher microfone e câmera. */
export function MobileDeviceModal({
  isMuted,
  micInputLevel,
  audioInputs,
  videoInputs,
  selectedMicId,
  selectedCamId,
  showMobileDeviceModal,
  setShowMobileDeviceModal,
  showToast,
  unlockAndNudgeRemoteAudio,
  handleSelectMicDevice,
  handleSelectCameraDevice,
}: MobileDeviceModalProps) {
  return (
    <>
      {/* MOBILE AUDIO/VIDEO DEVICE MODAL */}
      {showMobileDeviceModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 bg-black/70 z-50 flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setShowMobileDeviceModal(false)}
        >
          <DialogBehavior onClose={() => setShowMobileDeviceModal(false)} />
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-[#10141D] ring-1 ring-white/15 rounded-t-3xl sm:rounded-3xl p-5 safe-bottom space-y-4 text-xs text-white animate-sheet-up"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">
                Áudio, Microfone e Câmera
              </h3>
              <button
                type="button"
                onClick={() => setShowMobileDeviceModal(false)}
                className="h-8 w-8 rounded-xl bg-white/[0.06] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-white/[0.04] ring-1 ring-white/10 rounded-2xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-300">Nível do seu microfone</span>
                <span className="text-emerald-400 font-bold">
                  {isMuted ? "Silenciado" : "Captando"}
                </span>
              </div>
              <div className="w-full h-2 bg-black/50 rounded-full overflow-hidden">
                <div
                  style={{
                    width: `${isMuted ? 0 : Math.max(6, micInputLevel)}%`,
                  }}
                  className="h-full bg-emerald-400 transition-all duration-75"
                />
              </div>
            </div>

            {audioInputs.length > 0 && (
              <div className="space-y-1.5">
                <label className="text-slate-400 font-semibold block">
                  Microfone
                </label>
                <select
                  value={selectedMicId}
                  onChange={(e) => handleSelectMicDevice(e.target.value)}
                  className="w-full bg-[#080A0F] ring-1 ring-white/15 rounded-xl px-3 py-2.5 text-sm text-white"
                >
                  {audioInputs.map((m) => (
                    <option key={m.deviceId} value={m.deviceId}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {videoInputs.length > 0 && (
              <div className="space-y-1.5">
                <label className="text-slate-400 font-semibold block">
                  Câmera
                </label>
                <select
                  value={selectedCamId}
                  onChange={(e) => handleSelectCameraDevice(e.target.value)}
                  className="w-full bg-[#080A0F] ring-1 ring-white/15 rounded-xl px-3 py-2.5 text-sm text-white"
                >
                  {videoInputs.map((c) => (
                    <option key={c.deviceId} value={c.deviceId}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                unlockAndNudgeRemoteAudio();
                setShowMobileDeviceModal(false);
                showToast("Saída de som sincronizada!");
              }}
              className="w-full h-11 rounded-xl bg-emerald-500 text-slate-950 font-bold cursor-pointer"
            >
              Concluir e Sincronizar Áudio
            </button>
          </div>
        </div>
      )}
    </>
  );
}
