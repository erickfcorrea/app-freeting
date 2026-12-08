export interface RoomParticipant {
  id: string;
  name: string;
  role: "HOST" | "PARTICIPANT";
  isLocal: boolean;
  isSimulated?: boolean;
  isMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  isHandRaised: boolean;
  isSpeaking: boolean;
  /** Este participante está gravando a reunião (a gravação fica só no dispositivo dele). */
  isRecording?: boolean;
  avatarColor: string;
  joinedAtIso: string;
  stream?: MediaStream | null;
}

export interface RoomChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: string;
  isPinned?: boolean;
}

export interface SharedRoomFile {
  id: string;
  senderId: string;
  senderName: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  timestamp: string;
  blobUrl: string;
}

export interface RoomCaptionEntry {
  id: string;
  speakerName: string;
  text: string;
  timestamp: string;
}

export interface FloatingReaction {
  id: string;
  emoji: string;
  senderName: string;
  leftPercent: number;
}

export type WaitingParticipantMeta = Omit<RoomParticipant, "stream" | "isLocal">;

/** How the room's media travels: direct mesh or through the Cloudflare SFU. */
export type TransportMode = "p2p" | "sfu";

/**
 * Local-only notices about the transport (never sent over the network):
 * - `sfu-unavailable`: the SFU could not be started; the call stays on P2P.
 * - `quota-p2p`: the SFU quota ran out; back on P2P with data saver and capped video.
 * - `quota-ended`: the SFU quota ran out and the room was ended.
 * - `e2ee-unsupported`: the room is on the SFU and this browser cannot do E2EE.
 */
export type TransportNoticeKind =
  | "sfu-unavailable"
  | "quota-p2p"
  | "quota-ended"
  | "e2ee-unsupported";

export type RoomSignalPayload =
  | {
      type: "PEER_ANNOUNCE";
      participant: Omit<RoomParticipant, "stream" | "isLocal">;
      isReply?: boolean;
    }
  | {
      type: "ROSTER_SYNC";
      participants: Array<Omit<RoomParticipant, "stream" | "isLocal">>;
      roomLocked?: boolean;
      waitingRoomEnabled?: boolean;
    }
  | {
      type: "PEER_STATE_UPDATE";
      participantId: string;
      patch: Partial<Omit<RoomParticipant, "stream" | "isLocal">>;
    }
  | {
      type: "MEDIA_SYNC";
      participantId: string;
      hasAudio: boolean;
      hasVideo: boolean;
    }
  | {
      type: "ROOM_LOCK_STATE";
      locked: boolean;
    }
  | {
      type: "ROOM_LOCKED_REJECT";
      reason: string;
    }
  | {
      /** Estado do canal de sinalização com o servidor (emitido localmente, nunca pela rede). */
      type: "SIGNALING_STATE";
      state: "connected" | "reconnecting";
    }
  | {
      /** Aviso local sobre o transporte (emitido localmente, nunca pela rede). */
      type: "TRANSPORT_NOTICE";
      kind: TransportNoticeKind;
      /** A chamada não pode continuar: a interface sai pelo caminho normal. */
      fatal?: boolean;
    }
  | {
      /** Modo de transporte da sala e se a chave E2EE já está instalada (local, nunca pela rede). */
      type: "TRANSPORT_STATE";
      mode: TransportMode;
      e2ee: boolean;
    }
  | {
      type: "WAITING_ROOM_STATE";
      enabled: boolean;
    }
  | {
      type: "WAITING_ROOM_HOLD";
      waitingRoomEnabled: boolean;
    }
  | {
      type: "WAITING_ROOM_REJECTED";
      reason: string;
    }
  | {
      type: "WAITING_LIST_SYNC";
      waitingList: WaitingParticipantMeta[];
      waitingRoomEnabled: boolean;
    }
  | {
      type: "HOST_ADMIT_PEER";
      targetParticipantId: string;
      admit: boolean;
    }
  | {
      type: "HOST_MUTE_ALL";
      requestedBy: string;
    }
  | {
      type: "HOST_MUTE_PEER";
      targetParticipantId: string;
      requestedBy: string;
    }
  | { type: "PEER_LEAVE"; participantId: string }
  | { type: "CHAT_MESSAGE"; message: RoomChatMessage }
  | { type: "REACTION"; emoji: string; senderName: string }
  | { type: "CAPTION"; entry: RoomCaptionEntry }
  | {
      type: "WEBRTC_SDP";
      fromId: string;
      toId: string;
      description: RTCSessionDescriptionInit;
    }
  | {
      type: "WEBRTC_ICE";
      fromId: string;
      toId: string;
      candidate: RTCIceCandidateInit;
    };
