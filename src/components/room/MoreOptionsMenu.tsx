"use client";

import type { Dispatch, SetStateAction } from "react";
import { MoreVertical, Copy, FileText, Keyboard, Volume2, Zap, ShieldCheck, Settings } from "lucide-react";

export interface MoreOptionsMenuProps {
  refreshCatalogDevices: () => void | Promise<void>;
  setOpenDeviceMenu: Dispatch<SetStateAction<null | "mic" | "camera">>;
  setShowDeviceSelectorModal: Dispatch<SetStateAction<boolean>>;
  lowDataMode: boolean;
  setLowDataMode: Dispatch<SetStateAction<boolean>>;
  setShowShortcutsModal: Dispatch<SetStateAction<boolean>>;
  setShowReactionBar: Dispatch<SetStateAction<boolean>>;
  showMoreMenu: boolean;
  setShowMoreMenu: Dispatch<SetStateAction<boolean>>;
  setActiveDrawer: Dispatch<SetStateAction<null | "people" | "chat" | "activities" | "security">>;
  showToast: (msg: string, isExternalEvent?: boolean) => void;
  unlockAndNudgeRemoteAudio: () => void;
  handleExportMarkdownMinutes: () => void;
  handleCopyRoomLink: () => void | Promise<void>;
}

/** Botão "Mais opções" e seu menu (barra desktop). */
export function MoreOptionsMenu({
  refreshCatalogDevices,
  setOpenDeviceMenu,
  setShowDeviceSelectorModal,
  lowDataMode,
  setLowDataMode,
  setShowShortcutsModal,
  setShowReactionBar,
  showMoreMenu,
  setShowMoreMenu,
  setActiveDrawer,
  showToast,
  unlockAndNudgeRemoteAudio,
  handleExportMarkdownMinutes,
  handleCopyRoomLink,
}: MoreOptionsMenuProps) {
  return (
    <>
          {/* 8. More Room Options */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setOpenDeviceMenu(null);
                setShowReactionBar(false);
                setShowMoreMenu((v) => !v);
              }}
              title="Mais opções da sala"
              aria-label="Mais opções da sala"
              className="w-11 h-11 rounded-2xl bg-white/[0.05] hover:bg-white/10 text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {showMoreMenu && (
              <div className="absolute bottom-14 right-0 w-76 bg-[#151A23] ring-1 ring-white/15 rounded-2xl py-2 shadow-2xl z-40 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    void refreshCatalogDevices();
                    setShowDeviceSelectorModal(true);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5 text-white cursor-pointer"
                >
                  <Settings className="w-4 h-4 text-teal-400" />
                  <span>Microfone, Câmera e Alto-falante</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setLowDataMode((v) => !v);
                    showToast(
                      !lowDataMode
                        ? "Modo Otimizado para muitas pessoas ativado"
                        : "Modo de vídeo HD restaurado"
                    );
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5 text-white cursor-pointer"
                >
                  <Zap className="w-4 h-4 text-teal-400" />
                  <span>
                    {lowDataMode
                      ? "Desativar Economia de Dados"
                      : "Modo Otimizado (Salas Cheias)"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    unlockAndNudgeRemoteAudio();
                    showToast("Áudio da chamada sincronizado");
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5 text-white cursor-pointer"
                >
                  <Volume2 className="w-4 h-4 text-teal-400" />
                  <span>Sincronizar áudio da sala</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    handleCopyRoomLink();
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5 text-white cursor-pointer"
                >
                  <Copy className="w-4 h-4 text-teal-300" />
                  <span>Copiar link da reunião</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setActiveDrawer("security");
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5 text-white cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-teal-400" />
                  <span>Privacidade LGPD & Grade</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setShowShortcutsModal(true);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5 text-white cursor-pointer"
                >
                  <Keyboard className="w-4 h-4 text-amber-300" />
                  <span>Atalhos de Teclado e Acessibilidade</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    handleExportMarkdownMinutes();
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5 text-white cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-amber-300" />
                  <span>Baixar ata da reunião (.MD)</span>
                </button>
              </div>
            )}
          </div>
    </>
  );
}
