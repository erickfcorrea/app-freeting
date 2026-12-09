"use client";

import type { Dispatch, SetStateAction } from "react";
import type { UnlimitedRecordingSession } from "@/domain/unlimitedRecorder";
import { Captions, Hand, Copy, X, Disc, RefreshCw, Volume2, Sliders, Zap, ShieldCheck } from "lucide-react";
import { DialogBehavior } from "../a11y/DialogBehavior";

export interface MobileToolsSheetProps {
  lowDataMode: boolean;
  setLowDataMode: Dispatch<SetStateAction<boolean>>;
  isCaptionsOn: boolean;
  isHandRaised: boolean;
  showMobileToolsSheet: boolean;
  setShowMobileToolsSheet: Dispatch<SetStateAction<boolean>>;
  setShowMobileDeviceModal: Dispatch<SetStateAction<boolean>>;
  setActiveDrawer: Dispatch<SetStateAction<null | "people" | "chat" | "activities" | "security">>;
  recordingSession: UnlimitedRecordingSession | null;
  showToast: (msg: string, isExternalEvent?: boolean) => void;
  unlockAndNudgeRemoteAudio: () => void;
  refreshMediaDevices: () => void | Promise<void>;
  handleFlipMobileCamera: () => void | Promise<void>;
  handleStartUnlimitedRecording: () => void | Promise<void>;
  handleStopAndDownloadRecording: () => void | Promise<void>;
  handleToggleCaptions: () => void;
  handleToggleHandRaise: () => void;
  handleCopyRoomLink: () => void | Promise<void>;
}

/** Folha mobile com todas as ferramentas da sala. */
export function MobileToolsSheet({
  lowDataMode,
  setLowDataMode,
  isCaptionsOn,
  isHandRaised,
  showMobileToolsSheet,
  setShowMobileToolsSheet,
  setShowMobileDeviceModal,
  setActiveDrawer,
  recordingSession,
  showToast,
  unlockAndNudgeRemoteAudio,
  refreshMediaDevices,
  handleFlipMobileCamera,
  handleStartUnlimitedRecording,
  handleStopAndDownloadRecording,
  handleToggleCaptions,
  handleToggleHandRaise,
  handleCopyRoomLink,
}: MobileToolsSheetProps) {
  return (
    <>
      {/* MOBILE ALL-TOOLS ACTION SHEET */}
      {showMobileToolsSheet && (
        <div
          role="dialog"
          aria-modal="true"
          className="md:hidden fixed inset-0 bg-black/70 z-50 flex items-end"
          onClick={() => setShowMobileToolsSheet(false)}
        >
          <DialogBehavior onClose={() => setShowMobileToolsSheet(false)} />
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full bg-[#151A23] ring-1 ring-white/15 rounded-t-3xl p-5 safe-bottom space-y-4 animate-sheet-up"
          >
            <div className="w-10 h-1 rounded-full bg-white/25 mx-auto" />
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                Controles e Ferramentas
              </h3>
              <button
                type="button"
                onClick={() => setShowMobileToolsSheet(false)}
                className="h-8 w-8 rounded-xl bg-white/[0.06] text-slate-300 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setShowMobileToolsSheet(false);
                  unlockAndNudgeRemoteAudio();
                  showToast("Áudio da chamada sincronizado e ativo");
                }}
                className="p-3 rounded-2xl bg-white/[0.05] ring-1 ring-white/10 text-white flex flex-col items-center gap-2 font-semibold cursor-pointer"
              >
                <Volume2 className="w-5 h-5 text-emerald-400" />
                <span>Ativar Som</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolsSheet(false);
                  handleFlipMobileCamera();
                }}
                className="p-3 rounded-2xl bg-white/[0.05] ring-1 ring-white/10 text-white flex flex-col items-center gap-2 font-semibold cursor-pointer"
              >
                <RefreshCw className="w-5 h-5 text-emerald-300" />
                <span>Virar Câmera</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolsSheet(false);
                  setLowDataMode((v) => !v);
                  showToast(
                    !lowDataMode
                      ? "Modo Otimizado ativado"
                      : "Modo HD restaurado"
                  );
                }}
                className={`p-3 rounded-2xl flex flex-col items-center gap-2 font-semibold cursor-pointer ${
                  lowDataMode
                    ? "bg-emerald-500 text-slate-950 font-bold"
                    : "bg-white/[0.05] ring-1 ring-white/10 text-white"
                }`}
              >
                <Zap className="w-5 h-5" />
                <span>{lowDataMode ? "Economia ON" : "Otimizar Rede"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolsSheet(false);
                  if (!recordingSession) handleStartUnlimitedRecording();
                  else handleStopAndDownloadRecording();
                }}
                className={`p-3 rounded-2xl flex flex-col items-center gap-2 font-semibold cursor-pointer ${
                  recordingSession
                    ? "bg-rose-600 text-white font-bold"
                    : "bg-white/[0.05] ring-1 ring-white/10 text-white"
                }`}
              >
                <Disc className="w-5 h-5 text-rose-400" />
                <span>{recordingSession ? "Parar REC" : "Gravar Local"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolsSheet(false);
                  handleToggleHandRaise();
                }}
                className={`p-3 rounded-2xl flex flex-col items-center gap-2 font-semibold cursor-pointer ${
                  isHandRaised
                    ? "bg-amber-400 text-slate-950 font-bold"
                    : "bg-white/[0.05] ring-1 ring-white/10 text-white"
                }`}
              >
                <Hand className="w-5 h-5" />
                <span>{isHandRaised ? "Abaixar Mão" : "Levantar Mão"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolsSheet(false);
                  handleToggleCaptions();
                }}
                className={`p-3 rounded-2xl flex flex-col items-center gap-2 font-semibold cursor-pointer ${
                  isCaptionsOn
                    ? "bg-emerald-500 text-slate-950 font-bold"
                    : "bg-white/[0.05] ring-1 ring-white/10 text-white"
                }`}
              >
                <Captions className="w-5 h-5" />
                <span>Legendas CC</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolsSheet(false);
                  refreshMediaDevices();
                  setShowMobileDeviceModal(true);
                }}
                className="p-3 rounded-2xl bg-white/[0.05] ring-1 ring-white/10 text-white flex flex-col items-center gap-2 font-semibold cursor-pointer"
              >
                <Sliders className="w-5 h-5 text-emerald-300" />
                <span>Dispositivos</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolsSheet(false);
                  handleCopyRoomLink();
                }}
                className="p-3 rounded-2xl bg-white/[0.05] ring-1 ring-white/10 text-white flex flex-col items-center gap-2 font-semibold cursor-pointer"
              >
                <Copy className="w-5 h-5 text-teal-400" />
                <span>Copiar Link</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolsSheet(false);
                  setActiveDrawer("security");
                }}
                className="p-3 rounded-2xl bg-white/[0.05] ring-1 ring-white/10 text-white flex flex-col items-center gap-2 font-semibold cursor-pointer"
              >
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <span>Segurança e sala</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
