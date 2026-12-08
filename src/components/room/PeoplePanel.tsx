"use client";

import { Mic, MicOff, Video, VideoOff, Pin, Share2, VolumeX } from "lucide-react";
import type { RoomParticipant } from "@/services/webrtcRoomEngine";
import type { StageLayoutMode } from "./MeetingRoomView";

export interface PeoplePanelProps {
  isCreatorRole: boolean;
  layoutMode: StageLayoutMode;
  pinnedParticipantId: string | null;
  participants: RoomParticipant[];
  sortedParticipants: RoomParticipant[];
  handleNativeShareRoomLink: () => void | Promise<void>;
  handleTogglePinParticipant: (targetId: string) => void;
  handleHostMuteAll: () => void;
  handleHostMuteSingle: (target: RoomParticipant) => void;
}

/** Gaveta "Pessoas": lista, fixar em destaque e controles do organizador. */
export function PeoplePanel({
  isCreatorRole,
  layoutMode,
  pinnedParticipantId,
  participants,
  sortedParticipants,
  handleNativeShareRoomLink,
  handleTogglePinParticipant,
  handleHostMuteAll,
  handleHostMuteSingle,
}: PeoplePanelProps) {
  return (
    <>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={handleNativeShareRoomLink}
          className="w-full h-10 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Share2 className="w-4 h-4" />
          Compartilhar link de convite
        </button>

        {isCreatorRole && participants.length > 1 && (
          <button
            type="button"
            onClick={handleHostMuteAll}
            className="w-full h-9 px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 ring-1 ring-rose-400/35 text-rose-300 font-semibold flex items-center justify-center gap-2 cursor-pointer"
          >
            <VolumeX className="w-4 h-4" />
            Silenciar microfone de todos
          </button>
        )}
      </div>

      <div className="space-y-2 pt-2">
        {sortedParticipants.map((p) => {
          const isPinned =
            layoutMode === "spotlight" &&
            pinnedParticipantId === p.id;
          return (
            <div
              key={p.id}
              className="flex items-center justify-between p-3 rounded-xl bg-white/[0.04] ring-1 ring-white/[0.07] gap-2"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  style={{ backgroundColor: p.avatarColor }}
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-white font-bold shrink-0"
                >
                  {p.name.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate flex items-center gap-1">
                    <span className="truncate">{p.name}</span>
                    {p.isHandRaised && <span>✋</span>}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {p.role === "HOST"
                      ? "Organizador"
                      : "Convidado"}
                    {p.isScreenSharing ? " · Apresentando" : ""}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleTogglePinParticipant(p.id)}
                  title={
                    isPinned
                      ? "Remover destaque"
                      : "Fixar participante"
                  }
                  className={`w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer ${
                    isPinned
                      ? "bg-amber-400 text-slate-950"
                      : "hover:bg-white/10 text-slate-300"
                  }`}
                >
                  <Pin className="w-3.5 h-3.5" />
                </button>

                {isCreatorRole && !p.isLocal && !p.isMuted && (
                  <button
                    type="button"
                    onClick={() => handleHostMuteSingle(p)}
                    title="Silenciar participante"
                    className="w-7 h-7 rounded-lg hover:bg-rose-500/20 text-rose-300 flex items-center justify-center cursor-pointer"
                  >
                    <VolumeX className="w-3.5 h-3.5" />
                  </button>
                )}

                {p.isCameraOff ? (
                  <VideoOff className="w-4 h-4 text-slate-500" />
                ) : (
                  <Video className="w-4 h-4 text-emerald-400" />
                )}
                {p.isMuted ? (
                  <MicOff className="w-4 h-4 text-rose-400" />
                ) : (
                  <Mic className="w-4 h-4 text-emerald-400" />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
