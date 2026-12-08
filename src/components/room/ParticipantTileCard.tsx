"use client";

import { memo } from "react";
import { MicOff, Hand, UserPlus, Maximize2, Pin, RefreshCw } from "lucide-react";
import type { RoomParticipant } from "@/services/webrtcRoomEngine";
import { RemoteVideoSurface } from "./RemoteMedia";

/**
 * Memoized Participant Tile Card: prevents unnecessary DOM/GPU re-renders in large meetings.
 */
export const ParticipantTileCard = memo(function ParticipantTileCard({
  participant,
  isFilmstripTile,
  highContrastMode,
  isCameraOffLocal,
  isVirtualCamera,
  shouldMirrorLocalVideo,
  lowDataMode,
  isPinned,
  bindLocalVideoRef,
  onFlipCamera,
  onTogglePin,
  onToggleFullscreen,
  aloneInRoom,
  onInvite,
}: {
  aloneInRoom: boolean;
  onInvite?: () => void;
  participant: RoomParticipant;
  isFilmstripTile: boolean;
  highContrastMode: boolean;
  isCameraOffLocal: boolean;
  isVirtualCamera: boolean;
  shouldMirrorLocalVideo: boolean;
  lowDataMode: boolean;
  isPinned: boolean;
  bindLocalVideoRef: (el: HTMLVideoElement | null) => void;
  onFlipCamera: () => void;
  onTogglePin: (participantId: string) => void;
  onToggleFullscreen: () => void;
}) {
  const showRemoteCameraVideo =
    !participant.isLocal &&
    !participant.isCameraOff &&
    (!lowDataMode || participant.isScreenSharing) &&
    !!participant.stream &&
    participant.stream.getVideoTracks().some((t) => t.readyState === "live");

  return (
    <div
      className={`rounded-[20px] relative flex items-center justify-center overflow-hidden group transition-shadow ${
        isFilmstripTile
          ? "w-40 lg:w-full h-full shrink-0"
          : "w-full h-full min-h-0"
      } ${
        highContrastMode
          ? "bg-black border-2 border-yellow-400"
          : participant.isSpeaking && !participant.isMuted
          ? "bg-[#101520] ring-2 ring-emerald-400 shadow-[0_0_30px_-8px_rgba(16,185,129,0.5)]"
          : isPinned
          ? "bg-[#101520] ring-2 ring-amber-400"
          : "bg-[#101520] ring-1 ring-white/[0.08]"
      }`}
    >
      {/* Top-Right Mic Status / Equalizer + Flip Camera on Local Tile */}
      <div className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-10 flex items-center gap-1.5">
        {participant.isLocal && !isCameraOffLocal && !isVirtualCamera && (
          <button
            type="button"
            onClick={onFlipCamera}
            title="Inverter câmera"
            aria-label="Inverter câmera"
            className="w-8 h-8 rounded-xl bg-black/65 hover:bg-black/85 text-white ring-1 ring-white/15 flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        )}

        <div
          title={participant.isMuted ? "Microfone silenciado" : "Microfone ativo"}
          className={`h-8 px-2 rounded-xl flex items-center justify-center gap-1 backdrop-blur-md ${
            highContrastMode
              ? participant.isMuted
                ? "bg-black border border-yellow-400 text-yellow-300"
                : "bg-yellow-400 text-black"
              : participant.isMuted
              ? "bg-rose-950/85 text-rose-300 ring-1 ring-rose-400/35"
              : "bg-emerald-500/90 text-slate-950 font-bold"
          }`}
        >
          {participant.isMuted ? (
            <MicOff className="w-3.5 h-3.5" />
          ) : (
            <div className="flex items-end gap-0.5 h-3 px-0.5">
              <span className="w-0.5 h-full bg-current rounded-full animate-eq-1" />
              <span className="w-0.5 h-full bg-current rounded-full animate-eq-2" />
              <span className="w-0.5 h-full bg-current rounded-full animate-eq-3" />
            </div>
          )}
        </div>
      </div>

      {/* Raised Hand Badge */}
      {participant.isHandRaised && (
        <div className="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 z-10 bg-amber-400 text-slate-950 px-2.5 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1 shadow-md">
          <Hand className="w-3 h-3" />
          <span className="hidden sm:inline">Mão levantada</span>
        </div>
      )}

      {/* Visual Video Surface (Remote or Local) or Avatar */}
      {participant.isLocal && !isCameraOffLocal ? (
        <video
          ref={bindLocalVideoRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-cover ${
            shouldMirrorLocalVideo ? "-scale-x-100" : ""
          }`}
        />
      ) : showRemoteCameraVideo ? (
        <RemoteVideoSurface
          stream={participant.stream}
          fitMode={participant.isScreenSharing ? "contain" : "cover"}
        />
      ) : (
        <div className="relative flex flex-col items-center justify-center gap-2">
          <div
            style={{ backgroundColor: participant.avatarColor }}
            className={`${
              isFilmstripTile
                ? "w-11 h-11 text-base rounded-2xl"
                : aloneInRoom
                ? "w-28 h-28 sm:w-36 sm:h-36 text-5xl sm:text-6xl rounded-[2rem]"
                : "w-16 h-16 sm:w-22 sm:h-22 text-2xl sm:text-3xl rounded-3xl"
            } flex items-center justify-center font-bold text-white shadow-lg transition-transform ${
              !participant.isMuted ? "ring-4 ring-teal-400/60 scale-105" : "ring-1 ring-white/15"
            }`}
          >
            {participant.name.charAt(0).toUpperCase()}
          </div>
          {aloneInRoom && participant.isLocal && !isFilmstripTile && (
            <div className="mt-3 flex flex-col items-center gap-2 text-center px-4">
              <span className="text-base sm:text-lg font-bold text-white">
                {participant.name}
              </span>
              <span className="text-xs sm:text-sm text-slate-400 max-w-xs">
                Você é a única pessoa aqui. Compartilhe o link da sala para
                convidar alguém.
              </span>
              {onInvite && (
                <button
                  type="button"
                  onClick={onInvite}
                  className="mt-1 h-10 px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Convidar pessoas</span>
                </button>
              )}
            </div>
          )}
          {!participant.isLocal && lowDataMode && !participant.isCameraOff && (
            <span className="text-[10px] bg-black/65 text-teal-300 ring-1 ring-teal-400/25 px-2.5 py-0.5 rounded-lg">
              Vídeo pausado (Economia)
            </span>
          )}
        </div>
      )}

      {/* Hover / Tap Pin & Fullscreen Pill */}
      <div className={`hidden sm:flex absolute inset-0 ${aloneInRoom ? "items-start pt-3" : "items-center"} justify-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity pointer-events-none`}>
        <div className="pointer-events-auto bg-[#0D1016]/85 backdrop-blur-md text-slate-200 ring-1 ring-white/15 rounded-xl px-3 py-1.5 flex items-center gap-3 shadow-xl">
          <button
            type="button"
            onClick={onToggleFullscreen}
            title="Tela cheia"
            aria-label="Alternar tela cheia"
            className="w-8 h-8 -m-1.5 inline-flex items-center justify-center rounded-lg hover:text-teal-300 hover:bg-white/10 cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onTogglePin(participant.id)}
            title={isPinned ? "Desafixar destaque" : "Fixar em destaque"}
            aria-label={isPinned ? "Desafixar destaque" : "Fixar em destaque"}
            className={`w-8 h-8 -m-1.5 inline-flex items-center justify-center rounded-lg hover:text-amber-300 hover:bg-white/10 cursor-pointer ${
              isPinned ? "text-amber-400" : ""
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom-left Participant Nameplate */}
      <div className="absolute bottom-2.5 left-2.5 sm:bottom-3 sm:left-3 max-w-[86%] bg-black/70 backdrop-blur-md ring-1 ring-white/10 px-2.5 py-1 rounded-xl text-[11px] sm:text-xs font-semibold text-white flex items-center gap-1.5 truncate">
        {isPinned && <Pin className="w-3 h-3 text-amber-400 shrink-0" />}
        <span className="truncate">{participant.name}</span>
        {!isFilmstripTile && (
          <span className="hidden sm:inline text-[10px] font-medium text-teal-300 shrink-0">
            · {participant.role === "HOST" ? "Organizador" : "Participante"}
          </span>
        )}
      </div>
    </div>
  );
});
