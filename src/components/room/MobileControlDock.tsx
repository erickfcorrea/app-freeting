"use client";

import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { UnlimitedRecordingSession } from "@/domain/unlimitedRecorder";
import type { FreetingWebRtcRoomEngine } from "@/services/webrtcRoomEngine";
import { Mic, MicOff, Video, VideoOff, Smile, MoreVertical, PhoneOff } from "lucide-react";
import { REACTION_EMOJIS } from "./roomShared";

export interface MobileControlDockProps {
  displayName: string;
  isCreatorRole: boolean;
  isMuted: boolean;
  isCameraOff: boolean;
  lowDataMode: boolean;
  isCaptionsOn: boolean;
  isHandRaised: boolean;
  setShowMobileToolsSheet: Dispatch<SetStateAction<boolean>>;
  showReactionBar: boolean;
  setShowReactionBar: Dispatch<SetStateAction<boolean>>;
  recordingSession: UnlimitedRecordingSession | null;
  webrtcEngineRef: MutableRefObject<FreetingWebRtcRoomEngine | null>;
  spawnReaction: (emoji: string, senderName?: string) => void;
  handleToggleMic: () => void | Promise<void>;
  handleToggleCamera: () => void | Promise<void>;
  requestLeave: () => void;
}

/** Barra mobile de 5 botões (microfone, câmera, reações, ferramentas, sair). */
export function MobileControlDock({
  displayName,
  isCreatorRole,
  isMuted,
  isCameraOff,
  lowDataMode,
  isCaptionsOn,
  isHandRaised,
  setShowMobileToolsSheet,
  showReactionBar,
  setShowReactionBar,
  recordingSession,
  webrtcEngineRef,
  spawnReaction,
  handleToggleMic,
  handleToggleCamera,
  requestLeave,
}: MobileControlDockProps) {
  return (
    <>
      {/* ========================================================================
          MOBILE ERGONOMIC 5-BUTTON DOCK (< md)
          Preserves instant thumb-zone muscle memory: Mic, Cam, Reactions, Tools, End
         ======================================================================== */}
      <footer className="md:hidden h-19 px-3 flex items-center justify-center shrink-0 relative">
        {showReactionBar && (
          <div className="absolute bottom-21 left-1/2 -translate-x-1/2 bg-[#10141D] ring-1 ring-white/15 rounded-2xl px-3.5 py-2 flex items-center gap-2.5 shadow-2xl z-40">
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  const localSender =
                    displayName.trim() ||
                    (isCreatorRole ? "Organizador" : "Participante");
                  spawnReaction(emoji, localSender);
                  webrtcEngineRef.current?.broadcast({
                    type: "REACTION",
                    emoji,
                    senderName: localSender,
                  });
                }}
                className="text-2xl active:scale-125 transition-transform cursor-pointer px-1"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between w-full max-w-sm bg-[#10141D]/95 backdrop-blur-xl ring-1 ring-white/12 rounded-[22px] px-2.5 py-2 shadow-2xl">
          <button
            type="button"
            onClick={handleToggleMic}
            aria-pressed={!isMuted}
            aria-label={isMuted ? "Ativar microfone" : "Desativar microfone"}
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-colors relative cursor-pointer ${
              isMuted
                ? "bg-slate-700 text-white ring-1 ring-white/25"
                : "bg-emerald-500 text-slate-950"
            }`}
          >
            {isMuted ? (
              <MicOff className="w-5 h-5" />
            ) : (
              <Mic className="w-5 h-5" />
            )}
          </button>

          <button
            type="button"
            onClick={handleToggleCamera}
            aria-pressed={!isCameraOff}
            aria-label={isCameraOff ? "Ativar câmera" : "Desativar câmera"}
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-colors cursor-pointer ${
              isCameraOff
                ? "bg-slate-700 text-white ring-1 ring-white/25"
                : "bg-emerald-500 text-slate-950"
            }`}
          >
            {isCameraOff ? (
              <VideoOff className="w-5 h-5" />
            ) : (
              <Video className="w-5 h-5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowReactionBar((v) => !v)}
            aria-label="Reações"
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-colors cursor-pointer ${
              showReactionBar
                ? "bg-amber-400 text-slate-950"
                : "bg-white/[0.06] text-slate-200"
            }`}
          >
            <Smile className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setShowMobileToolsSheet(true)}
            aria-label="Mais ferramentas da reunião"
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-colors relative cursor-pointer ${
              recordingSession || isHandRaised || isCaptionsOn || lowDataMode
                ? "bg-teal-500/25 text-teal-300 ring-1 ring-teal-400/40"
                : "bg-white/[0.06] text-slate-200"
            }`}
          >
            <MoreVertical className="w-5 h-5" />
            {recordingSession && (
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 absolute top-1 right-1" />
            )}
          </button>

          <button
            type="button"
            onClick={requestLeave}
            aria-label="Encerrar e sair da chamada"
            className="w-15 h-12 rounded-2xl bg-rose-600 active:bg-rose-500 text-white flex items-center justify-center shadow-md cursor-pointer"
          >
            <PhoneOff className="w-5 h-5" />
          </button>
        </div>
      </footer>
    </>
  );
}
