"use client";

import React, { memo } from "react";
import { ShieldCheck, Check, X, Clock, PhoneOff } from "lucide-react";
import { WaitingParticipantMeta } from "@/services/webrtcRoomEngine";

interface HostWaitingBannerProps {
  waitingList: WaitingParticipantMeta[];
  onAdmit: (peerId: string, admit: boolean) => void;
  onAdmitAll: () => void;
  isHC?: boolean;
}

export const HostWaitingRoomBanner = memo(function HostWaitingRoomBanner({
  waitingList,
  onAdmit,
  onAdmitAll,
  isHC = false,
}: HostWaitingBannerProps) {
  if (waitingList.length === 0) return null;

  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="Solicitações na Sala de Espera"
      className={`fixed top-16 right-4 z-40 max-w-sm w-[calc(100%-2rem)] rounded-2xl p-4 shadow-2xl space-y-3 ${
        isHC
          ? "bg-black border-2 border-yellow-400 text-yellow-300"
          : "bg-[#151A23]/95 backdrop-blur-md border border-teal-500/40 text-slate-100"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-teal-400">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>Sala de Espera ({waitingList.length})</span>
        </div>
        {waitingList.length > 1 && (
          <button
            type="button"
            onClick={onAdmitAll}
            className="text-xs font-semibold text-teal-400 hover:underline cursor-pointer"
          >
            Permitir todos
          </button>
        )}
      </div>

      <div className="space-y-2 max-h-48 overflow-y-auto">
        {waitingList.map((guest) => (
          <div
            key={guest.id}
            className="flex items-center justify-between gap-2 rounded-xl bg-white/5 px-3 py-2"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0"
                style={{ backgroundColor: guest.avatarColor || "#0d9488" }}
              >
                {(guest.name || "C").charAt(0).toUpperCase()}
              </div>
              <span className="text-xs font-semibold truncate">
                {guest.name}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onAdmit(guest.id, false)}
                aria-label={`Recusar ${guest.name}`}
                className="w-8 h-8 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-400 flex items-center justify-center cursor-pointer"
                title="Recusar"
              >
                <X className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onAdmit(guest.id, true)}
                aria-label={`Permitir ${guest.name}`}
                className="h-8 px-3 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Permitir</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
});

interface GuestWaitingHoldOverlayProps {
  roomCode: string;
  onCancel: () => void;
  isHC?: boolean;
}

export const GuestWaitingHoldOverlay = memo(function GuestWaitingHoldOverlay({
  roomCode,
  onCancel,
  isHC = false,
}: GuestWaitingHoldOverlayProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-50 bg-[#0D1016]/95 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        className={`max-w-md w-full rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-2xl ${
          isHC
            ? "bg-black border-2 border-yellow-400 text-yellow-300"
            : "bg-[#151A23] border border-white/10 text-slate-100"
        }`}
      >
        <div className="w-14 h-14 rounded-2xl bg-[#0D9488]/15 text-[#14B8A6] flex items-center justify-center mx-auto">
          <Clock className="w-7 h-7 animate-pulse" />
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-bold">Aguardando liberação</h2>
          <p className="text-sm text-slate-400 leading-relaxed">
            O organizador da sala <code className="text-teal-400">{roomCode}</code>{" "}
            foi avisado. Você entrará automaticamente assim que ele autorizar.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="h-11 px-5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
        >
          <PhoneOff className="w-4 h-4" />
          <span>Cancelar e sair</span>
        </button>
      </div>
    </div>
  );
});
