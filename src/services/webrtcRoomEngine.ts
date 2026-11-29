import {
  getApiEndpoint,
  getSignalingWebSocketUrl,
} from "@/config/apiClient";
import {
  SlidingWindowRateLimiter,
  isPrototypeSafeObject,
  sanitizeSafeText,
} from "@/domain/securityGuard";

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

const AVATAR_COLORS = [
  "#059669",
  "#b45309",
  "#0f766e",
  "#be123c",
  "#0369a1",
  "#334155",
];

function buildNeutralIceServers(): RTCIceServer[] {
  const customTurn = (process.env.NEXT_PUBLIC_TURN_URL || "").trim();
  const customUser = (process.env.NEXT_PUBLIC_TURN_USER || "").trim();
  const customPass = (process.env.NEXT_PUBLIC_TURN_PASS || "").trim();

  const servers: RTCIceServer[] = [
    // STUN padrão aberto RFC 5389 (Cloudflare Anycast — zero servidores do Google)
    { urls: "stun:stun.cloudflare.com:3478" },
    {
      urls: [
        "turn:openrelay.metered.ca:80",
        "turn:openrelay.metered.ca:443",
        "turn:openrelay.metered.ca:443?transport=tcp",
      ],
      username: "openrelayproject",
      credential: "openrelayproject",
    },
  ];

  if (customTurn) {
    servers.unshift({
      urls: customTurn,
      ...(customUser ? { username: customUser } : {}),
      ...(customPass ? { credential: customPass } : {}),
    });
  }

  return servers;
}

const RTC_ICE_SERVERS: RTCIceServer[] = buildNeutralIceServers();

export function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

/**
 * Motor WebRTC P2P Nativo W3C (100% Próprio — Zero PeerJS / Zero APIs do Google):
 * 1. Sinalização própria via `api-freeting` (WebSocket `/ws` com fallback automático HTTP `/api/signaling/*`)
 *    + `BroadcastChannel` local para abas no mesmo dispositivo.
 * 2. Conexão de mídia direta entre navegadores (`RTCPeerConnection` criptografado com DTLS-SRTP).
 * 3. Stream bidirecional persistente `[audio, video]` + troca instantânea de faixas com `RTCRtpTransceiver.sender.replaceTrack()`.
 * 4. Buffer de candidatos ICE prematuros (`pendingIceByPeer`) + negociação livre de colisão (`Perfect Negotiation`).
 */
export class FreetingWebRtcRoomEngine {
  private roomCode: string;
  private localId: string;
  private localParticipantMeta: Omit<RoomParticipant, "stream" | "isLocal"> | null =
    null;
  private knownRoster = new Map<
    string,
    Omit<RoomParticipant, "stream" | "isLocal">
  >();
  private roomLocked = false;
  private ipRelayPrivacyMode = false;
  private signalRateLimiter = new SlidingWindowRateLimiter(80, 2000);

  // Transporte 1: Servidor Próprio `api-freeting` (WebSocket /ws ou Fallback HTTP /api/signaling)
  private signalingSocket: WebSocket | null = null;
  private signalingMode: "ws" | "http" | "local-only" = "local-only";
  private httpPollTimer: ReturnType<typeof setInterval> | null = null;
  private wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // Transporte 2: BroadcastChannel (Abas no mesmo navegador / desenvolvimento offline)
  private channel: BroadcastChannel | null = null;

  // Conexões P2P W3C RTCPeerConnection diretas por participante remoto
  private peerConnections = new Map<string, RTCPeerConnection>();
  private pendingIceByPeer = new Map<string, RTCIceCandidateInit[]>();
  private makingOfferForPeer = new Set<string>();

  // Faixas locais e geradores silenciosos/pretos de fallback para manter m-lines simétricas
  private localStream: MediaStream | null = null;
  private dummyAudioCtx: AudioContext | null = null;
  private dummyAudioOsc: OscillatorNode | null = null;
  private dummyAudioTrack: MediaStreamTrack | null = null;
  private dummyVideoTrack: MediaStreamTrack | null = null;
  private isDisconnecting = false;

  private onSignalCallback: (payload: RoomSignalPayload) => void;
  private onRemoteStreamCallback: (peerId: string, stream: MediaStream) => void;
  private onRoleResolvedCallback?: (role: "HOST" | "PARTICIPANT") => void;

  constructor(options: {
    roomCode: string;
    localId: string;
    onSignal: (payload: RoomSignalPayload) => void;
    onRemoteStream: (peerId: string, stream: MediaStream) => void;
    onRoleResolved?: (role: "HOST" | "PARTICIPANT") => void;
  }) {
    this.roomCode = options.roomCode;
    this.localId = options.localId;
    this.onSignalCallback = options.onSignal;
    this.onRemoteStreamCallback = options.onRemoteStream;
    this.onRoleResolvedCallback = options.onRoleResolved;
  }

  private ensureFallbackTracks(): void {
    if (typeof document === "undefined" || typeof window === "undefined") return;

    if (!this.dummyVideoTrack || this.dummyVideoTrack.readyState === "ended") {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 4;
        canvas.height = 4;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#0D1016";
          ctx.fillRect(0, 0, 4, 4);
        }
        const vStream = canvas.captureStream(1);
        const vTrack = vStream.getVideoTracks()[0] || null;
        if (vTrack) {
          vTrack.enabled = false;
          this.dummyVideoTrack = vTrack;
        }
      } catch {
        // ignore
      }
    }

    if (!this.dummyAudioTrack || this.dummyAudioTrack.readyState === "ended") {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          gain.gain.value = 0;
          const dest = ctx.createMediaStreamDestination();
          osc.connect(gain);
          gain.connect(dest);
          osc.start();

          const aTrack = dest.stream.getAudioTracks()[0] || null;
          if (aTrack) {
            aTrack.enabled = false;
            this.dummyAudioCtx = ctx;
            this.dummyAudioOsc = osc;
            this.dummyAudioTrack = aTrack;
          }
        }
      } catch {
        // ignore
      }
    }
  }

  private getActiveAudioTrack(): MediaStreamTrack | null {
    const liveRealAudio = this.localStream
      ?.getAudioTracks()
      .find((t) => t.readyState === "live");
    if (liveRealAudio) return liveRealAudio;
    this.ensureFallbackTracks();
    return this.dummyAudioTrack;
  }

  private getActiveVideoTrack(): MediaStreamTrack | null {
    const liveRealVideo = this.localStream
      ?.getVideoTracks()
      .find((t) => t.readyState === "live");
    if (liveRealVideo) return liveRealVideo;
    this.ensureFallbackTracks();
    return this.dummyVideoTrack;
  }

  private buildUnifiedOutboundStream(): MediaStream {
    const composite = new MediaStream();
    const audioTrack = this.getActiveAudioTrack();
    const videoTrack = this.getActiveVideoTrack();
    if (audioTrack) composite.addTrack(audioTrack);
    if (videoTrack) composite.addTrack(videoTrack);
    return composite;
  }

  /**
   * Regra determinística anti-colisão: apenas o par cujo `id` é lexicograficamente menor
   * dispara a Oferta SDP inicial (`createOffer`), evitando colisão simultânea.
   */
  private isDeterministicOfferInitiator(remotePeerId: string): boolean {
    return this.localId < remotePeerId;
  }

  public connect(
    localParticipant: Omit<RoomParticipant, "stream" | "isLocal">,
    stream: MediaStream | null,
    preferHostRole = true,
    ipRelayPrivacyMode = false
  ): void {
    this.isDisconnecting = false;
    this.ipRelayPrivacyMode = ipRelayPrivacyMode;
    this.localParticipantMeta = { ...localParticipant };
    this.localStream = stream;
    this.knownRoster.set(this.localId, this.localParticipantMeta);

    this.ensureFallbackTracks();
    this.initBroadcastChannel();
    this.initSelfOwnedSignaling(preferHostRole);
  }

  private initBroadcastChannel(): void {
    if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;

    this.channel = new BroadcastChannel(`freeting_room_${this.roomCode}`);
    this.channel.onmessage = async (event: MessageEvent<unknown>) => {
      if (this.isDisconnecting) return;
      // Quando conectado ao servidor `api-freeting`, ele já coordena todos os peers
      if (this.signalingMode === "ws" || this.signalingMode === "http") return;

      const sanitized = this.sanitizeIncomingSignal(event.data);
      if (!sanitized) return;
      await this.handleIncomingSignal(sanitized);
    };

    if (this.localParticipantMeta) {
      this.broadcastLocalChannel({
        type: "PEER_ANNOUNCE",
        participant: this.localParticipantMeta,
        isReply: false,
      });
    }
  }

  /**
   * Conecta ao servidor próprio `api-freeting` via WebSocket `/ws`.
   * Caso WebSocket esteja bloqueado na rede, faz fallback transparente para HTTP `/api/signaling/*`.
   */
  private initSelfOwnedSignaling(preferHostRole: boolean): void {
    if (typeof window === "undefined") return;

    try {
      const wsUrl = getSignalingWebSocketUrl();
      const ws = new WebSocket(wsUrl);
      let opened = false;

      const fallbackTimeout = setTimeout(() => {
        if (!opened && !this.isDisconnecting) {
          try {
            ws.close();
          } catch {
            // ignore
          }
          this.initHttpSignalingFallback(preferHostRole);
        }
      }, 3500);

      ws.onopen = () => {
        if (this.isDisconnecting) {
          clearTimeout(fallbackTimeout);
          ws.close();
          return;
        }
        opened = true;
        clearTimeout(fallbackTimeout);
        this.signalingSocket = ws;
        this.signalingMode = "ws";
        this.stopHttpPolling();

        ws.send(
          JSON.stringify({
            action: "JOIN_ROOM",
            roomCode: this.roomCode,
            preferHost: preferHostRole,
            participant: this.localParticipantMeta,
          })
        );
      };

      ws.onmessage = async (ev) => {
        if (this.isDisconnecting || typeof ev.data !== "string") return;
        try {
          const parsed: unknown = JSON.parse(ev.data);
          if (!isPrototypeSafeObject(parsed)) return;

          if (parsed.type === "JOIN_ACK") {
            const resolvedRole: "HOST" | "PARTICIPANT" =
              parsed.role === "HOST" ? "HOST" : "PARTICIPANT";
            if (this.localParticipantMeta) {
              this.localParticipantMeta = {
                ...this.localParticipantMeta,
                role: resolvedRole,
              };
              this.knownRoster.set(this.localId, this.localParticipantMeta);
              this.onRoleResolvedCallback?.(resolvedRole);
            }
            if (typeof parsed.roomLocked === "boolean") {
              this.roomLocked = parsed.roomLocked;
              this.onSignalCallback({
                type: "ROOM_LOCK_STATE",
                locked: parsed.roomLocked,
              });
            }
            if (Array.isArray(parsed.participants)) {
              for (const rawPeer of parsed.participants) {
                const wrapped = this.sanitizeIncomingSignal({
                  type: "PEER_ANNOUNCE",
                  participant: rawPeer,
                  isReply: true,
                });
                if (wrapped && wrapped.type === "PEER_ANNOUNCE") {
                  await this.registerRemoteParticipantAndNegotiate(
                    wrapped.participant
                  );
                }
              }
            }
            return;
          }

          const sanitized = this.sanitizeIncomingSignal(parsed);
          if (sanitized) {
            await this.handleIncomingSignal(sanitized);
          }
        } catch {
          // ignore malformed packet
        }
      };

      ws.onerror = () => {
        if (!opened && !this.isDisconnecting) {
          clearTimeout(fallbackTimeout);
          this.initHttpSignalingFallback(preferHostRole);
        }
      };

      ws.onclose = () => {
        if (this.signalingSocket === ws) {
          this.signalingSocket = null;
        }
        if (!this.isDisconnecting && opened) {
          this.signalingMode = "local-only";
          this.wsReconnectTimer = setTimeout(() => {
            if (!this.isDisconnecting) {
              this.initSelfOwnedSignaling(preferHostRole);
            }
          }, 2500);
        }
      };
    } catch {
      this.initHttpSignalingFallback(preferHostRole);
    }
  }

  private async initHttpSignalingFallback(preferHostRole: boolean): Promise<void> {
    if (this.isDisconnecting || this.signalingMode === "ws") return;

    try {
      const res = await fetch(getApiEndpoint("/api/signaling/join"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomCode: this.roomCode,
          preferHost: preferHostRole,
          participant: this.localParticipantMeta,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data?.code === "ROOM_LOCKED") {
          this.onSignalCallback({
            type: "ROOM_LOCKED_REJECT",
            reason: data.error || "Sala trancada pelo organizador.",
          });
        }
        return;
      }

      this.signalingMode = "http";
      const resolvedRole: "HOST" | "PARTICIPANT" =
        data.role === "HOST" ? "HOST" : "PARTICIPANT";
      if (this.localParticipantMeta) {
        this.localParticipantMeta = {
          ...this.localParticipantMeta,
          role: resolvedRole,
        };
        this.knownRoster.set(this.localId, this.localParticipantMeta);
        this.onRoleResolvedCallback?.(resolvedRole);
      }

      if (Array.isArray(data.participants)) {
        for (const rawPeer of data.participants) {
          const wrapped = this.sanitizeIncomingSignal({
            type: "PEER_ANNOUNCE",
            participant: rawPeer,
            isReply: true,
          });
          if (wrapped && wrapped.type === "PEER_ANNOUNCE") {
            await this.registerRemoteParticipantAndNegotiate(
              wrapped.participant
            );
          }
        }
      }

      this.stopHttpPolling();
      this.httpPollTimer = setInterval(async () => {
        if (this.isDisconnecting || this.signalingMode !== "http") return;
        try {
          const pollUrl = `${getApiEndpoint(
            "/api/signaling/poll"
          )}?roomCode=${encodeURIComponent(
            this.roomCode
          )}&peerId=${encodeURIComponent(this.localId)}`;
          const pollRes = await fetch(pollUrl, { cache: "no-store" });
          if (!pollRes.ok) return;
          const pollJson = await pollRes.json();
          if (Array.isArray(pollJson.messages)) {
            for (const msg of pollJson.messages) {
              const sanitized = this.sanitizeIncomingSignal(msg);
              if (sanitized) {
                await this.handleIncomingSignal(sanitized);
              }
            }
          }
        } catch {
          // ignore transient network hiccup
        }
      }, 900);
    } catch {
      // Caso o Render esteja acordando (cold start), mantém BroadcastChannel ativo e re-tenta em 4s
      this.signalingMode = "local-only";
      if (!this.isDisconnecting) {
        if (this.wsReconnectTimer) clearTimeout(this.wsReconnectTimer);
        this.wsReconnectTimer = setTimeout(() => {
          if (!this.isDisconnecting && this.signalingMode === "local-only") {
            this.initSelfOwnedSignaling(preferHostRole);
          }
        }, 4000);
      }
    }
  }

  private stopHttpPolling(): void {
    if (this.httpPollTimer) {
      clearInterval(this.httpPollTimer);
      this.httpPollTimer = null;
    }
  }

  private sendSignalToServer(payload: RoomSignalPayload): void {
    if (
      this.signalingMode === "ws" &&
      this.signalingSocket &&
      this.signalingSocket.readyState === WebSocket.OPEN
    ) {
      try {
        this.signalingSocket.send(
          JSON.stringify({
            action: "SIGNAL",
            signal: payload,
          })
        );
        return;
      } catch {
        // fallback below
      }
    }

    if (this.signalingMode === "http") {
      fetch(getApiEndpoint("/api/signaling/send"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomCode: this.roomCode,
          peerId: this.localId,
          signal: payload,
        }),
      }).catch(() => {});
    }
  }

  private dispatchSignal(payload: RoomSignalPayload): void {
    if (this.signalingMode === "ws" || this.signalingMode === "http") {
      this.sendSignalToServer(payload);
    } else {
      this.broadcastLocalChannel(payload);
    }
  }

  private async registerRemoteParticipantAndNegotiate(
    participant: Omit<RoomParticipant, "stream" | "isLocal">
  ): Promise<void> {
    if (participant.id === this.localId) return;
    this.knownRoster.set(participant.id, participant);
    this.onSignalCallback({
      type: "PEER_ANNOUNCE",
      participant,
      isReply: true,
    });

    await this.ensurePeerConnection(
      participant.id,
      this.isDeterministicOfferInitiator(participant.id)
    );
  }

  private async ensurePeerConnection(
    remotePeerId: string,
    shouldCreateOffer: boolean
  ): Promise<RTCPeerConnection | null> {
    if (typeof window === "undefined" || !("RTCPeerConnection" in window)) {
      return null;
    }

    const existing = this.peerConnections.get(remotePeerId);
    if (existing && existing.signalingState !== "closed") {
      this.syncTracksOnPeerConnection(existing);
      return existing;
    }

    const pc = new RTCPeerConnection({
      iceServers: RTC_ICE_SERVERS,
      iceCandidatePoolSize: 4,
      ...(this.ipRelayPrivacyMode
        ? { iceTransportPolicy: "relay" as RTCIceTransportPolicy }
        : {}),
    });
    this.peerConnections.set(remotePeerId, pc);

    const outbound = this.buildUnifiedOutboundStream();
    outbound.getTracks().forEach((track) => {
      pc.addTrack(track, outbound);
    });
    this.applyAdaptivePeerQoS(pc);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && !this.isDisconnecting) {
        this.dispatchSignal({
          type: "WEBRTC_ICE",
          fromId: this.localId,
          toId: remotePeerId,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (this.isDisconnecting) return;
      if (pc.iceConnectionState === "failed") {
        try {
          pc.restartIce?.();
        } catch {
          // ignore
        }
      }
    };

    pc.ontrack = (ev) => {
      if (this.isDisconnecting) return;
      if (ev.streams && ev.streams[0]) {
        this.onRemoteStreamCallback(remotePeerId, ev.streams[0]);
      } else {
        const currentPeer = this.knownRoster.get(remotePeerId);
        const stream = new MediaStream([ev.track]);
        if (currentPeer) {
          this.onRemoteStreamCallback(remotePeerId, stream);
        }
      }
    };

    if (shouldCreateOffer) {
      await this.negotiateOfferWithPeer(remotePeerId, pc);
    }

    return pc;
  }

  private async negotiateOfferWithPeer(
    remotePeerId: string,
    pc: RTCPeerConnection
  ): Promise<void> {
    if (this.makingOfferForPeer.has(remotePeerId)) return;
    try {
      this.makingOfferForPeer.add(remotePeerId);
      const offer = await pc.createOffer();
      if (pc.signalingState !== "stable") return;
      await pc.setLocalDescription(offer);
      if (pc.localDescription) {
        this.dispatchSignal({
          type: "WEBRTC_SDP",
          fromId: this.localId,
          toId: remotePeerId,
          description: {
            type: pc.localDescription.type,
            sdp: pc.localDescription.sdp,
          },
        });
      }
    } catch {
      // ignore negotiation race
    } finally {
      this.makingOfferForPeer.delete(remotePeerId);
    }
  }

  private async handleRemoteSdp(
    fromId: string,
    description: RTCSessionDescriptionInit
  ): Promise<void> {
    const pc = await this.ensurePeerConnection(fromId, false);
    if (!pc) return;

    const isPolite = this.localId > fromId;
    const offerCollision =
      description.type === "offer" &&
      (this.makingOfferForPeer.has(fromId) || pc.signalingState !== "stable");

    if (offerCollision && !isPolite) {
      return;
    }

    try {
      if (offerCollision) {
        await pc.setLocalDescription({ type: "rollback" });
      }
      await pc.setRemoteDescription(new RTCSessionDescription(description));

      // Drena candidatos ICE que chegaram antes do SDP remoto ser aplicado
      const queued = this.pendingIceByPeer.get(fromId);
      if (queued && queued.length > 0) {
        this.pendingIceByPeer.delete(fromId);
        for (const cand of queued) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
          } catch {
            // ignore
          }
        }
      }

      if (description.type === "offer") {
        this.syncTracksOnPeerConnection(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (pc.localDescription) {
          this.dispatchSignal({
            type: "WEBRTC_SDP",
            fromId: this.localId,
            toId: fromId,
            description: {
              type: pc.localDescription.type,
              sdp: pc.localDescription.sdp,
            },
          });
        }
      }
    } catch {
      // ignore malformed SDP
    }
  }

  private async handleRemoteIce(
    fromId: string,
    candidate: RTCIceCandidateInit
  ): Promise<void> {
    const pc = this.peerConnections.get(fromId);
    if (!pc || !pc.remoteDescription || !pc.remoteDescription.type) {
      const list = this.pendingIceByPeer.get(fromId) || [];
      if (list.length < 60) {
        list.push(candidate);
        this.pendingIceByPeer.set(fromId, list);
      }
      return;
    }
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ignore stale ICE candidate
    }
  }

  private syncTracksOnPeerConnection(
    pc: RTCPeerConnection | null | undefined
  ): boolean {
    if (!pc || pc.signalingState === "closed") return false;

    const targetAudio = this.getActiveAudioTrack();
    const targetVideo = this.getActiveVideoTrack();
    let needsRenegotiation = false;

    const replaceForKind = (
      kind: "audio" | "video",
      nextTrack: MediaStreamTrack | null
    ) => {
      if (!nextTrack) return;

      let sender: RTCRtpSender | undefined;
      if (typeof pc.getTransceivers === "function") {
        const transceiver = pc
          .getTransceivers()
          .find(
            (t) =>
              t.receiver?.track?.kind === kind || t.sender?.track?.kind === kind
          );
        if (transceiver) {
          sender = transceiver.sender;
          if (
            transceiver.direction === "recvonly" ||
            transceiver.direction === "inactive"
          ) {
            try {
              transceiver.direction = "sendrecv";
              needsRenegotiation = true;
            } catch {
              // ignore
            }
          }
        }
      }

      if (!sender) {
        sender = pc.getSenders().find((s) => s.track?.kind === kind);
      }

      if (sender) {
        if (sender.track !== nextTrack) {
          sender.replaceTrack(nextTrack).catch(() => {});
        }
      } else {
        try {
          pc.addTrack(nextTrack, this.buildUnifiedOutboundStream());
          needsRenegotiation = true;
        } catch {
          // ignore
        }
      }
    };

    replaceForKind("audio", targetAudio);
    replaceForKind("video", targetVideo);
    this.applyAdaptivePeerQoS(pc);
    return needsRenegotiation;
  }

  private applyAdaptivePeerQoS(pc: RTCPeerConnection | null | undefined): void {
    if (
      !pc ||
      pc.signalingState === "closed" ||
      typeof pc.getSenders !== "function"
    ) {
      return;
    }

    const totalPeers = Math.max(1, this.knownRoster.size);
    const isSharingScreen = Boolean(
      this.localParticipantMeta?.isScreenSharing
    );

    let maxVideoBitrate = 1_400_000;
    let maxVideoFramerate = 30;
    let scaleDown = 1;

    if (isSharingScreen) {
      maxVideoBitrate = totalPeers >= 8 ? 1_200_000 : 1_800_000;
      maxVideoFramerate = 15;
      scaleDown = 1;
    } else if (totalPeers >= 10) {
      maxVideoBitrate = 180_000;
      maxVideoFramerate = 15;
      scaleDown = 2.5;
    } else if (totalPeers >= 6) {
      maxVideoBitrate = 320_000;
      maxVideoFramerate = 18;
      scaleDown = 2;
    } else if (totalPeers >= 3) {
      maxVideoBitrate = 650_000;
      maxVideoFramerate = 24;
      scaleDown = 1.5;
    }

    pc.getSenders().forEach((sender) => {
      const kind = sender.track?.kind;
      if (!kind || typeof sender.getParameters !== "function") return;

      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        if (kind === "audio") {
          params.encodings[0].maxBitrate = 48_000;
          (
            params.encodings[0] as RTCRtpEncodingParameters & {
              priority?: string;
              networkPriority?: string;
            }
          ).priority = "high";
          (
            params.encodings[0] as RTCRtpEncodingParameters & {
              priority?: string;
              networkPriority?: string;
            }
          ).networkPriority = "high";
        } else if (kind === "video") {
          if (sender.track && "contentHint" in sender.track) {
            try {
              sender.track.contentHint = isSharingScreen ? "detail" : "motion";
            } catch {
              // ignore
            }
          }
          params.encodings[0].maxBitrate = maxVideoBitrate;
          params.encodings[0].maxFramerate = maxVideoFramerate;
          params.encodings[0].scaleResolutionDownBy = scaleDown;
        }
        sender.setParameters(params).catch(() => {});
      } catch {
        // ignore browser-specific constraints
      }
    });
  }

  public refreshAllPeersQoS(): void {
    this.peerConnections.forEach((pc) => this.applyAdaptivePeerQoS(pc));
  }

  private sanitizeIncomingSignal(raw: unknown): RoomSignalPayload | null {
    if (!isPrototypeSafeObject(raw) || typeof raw.type !== "string") {
      return null;
    }
    if (!this.signalRateLimiter.allow("incoming")) {
      return null;
    }

    switch (raw.type) {
      case "PEER_ANNOUNCE": {
        if (!isPrototypeSafeObject(raw.participant)) return null;
        const p = raw.participant;
        const id = sanitizeSafeText(p.id, 64);
        const name = sanitizeSafeText(p.name, 60);
        if (!id || !name) return null;
        return {
          type: "PEER_ANNOUNCE",
          isReply: Boolean(raw.isReply),
          participant: {
            id,
            name,
            role: p.role === "HOST" ? "HOST" : "PARTICIPANT",
            isSimulated: Boolean(p.isSimulated),
            isMuted: Boolean(p.isMuted),
            isCameraOff: Boolean(p.isCameraOff),
            isScreenSharing: Boolean(p.isScreenSharing),
            isHandRaised: Boolean(p.isHandRaised),
            isSpeaking: Boolean(p.isSpeaking),
            avatarColor: /^#[0-9a-fA-F]{6}$/.test(String(p.avatarColor || ""))
              ? String(p.avatarColor)
              : "#059669",
            joinedAtIso:
              sanitizeSafeText(p.joinedAtIso, 40) || new Date().toISOString(),
          },
        };
      }
      case "ROSTER_SYNC": {
        if (!Array.isArray(raw.participants) || raw.participants.length > 100) {
          return null;
        }
        const sanitizedList: Array<Omit<RoomParticipant, "stream" | "isLocal">> =
          [];
        for (const item of raw.participants) {
          const wrapped = this.sanitizeIncomingSignal({
            type: "PEER_ANNOUNCE",
            participant: item,
          });
          if (wrapped && wrapped.type === "PEER_ANNOUNCE") {
            sanitizedList.push(wrapped.participant);
          }
        }
        return {
          type: "ROSTER_SYNC",
          participants: sanitizedList,
          roomLocked:
            typeof raw.roomLocked === "boolean" ? raw.roomLocked : undefined,
        };
      }
      case "PEER_STATE_UPDATE": {
        const pid = sanitizeSafeText(raw.participantId, 64);
        if (!pid || !isPrototypeSafeObject(raw.patch)) return null;
        const patch: Partial<Omit<RoomParticipant, "stream" | "isLocal">> = {};
        if (typeof raw.patch.isMuted === "boolean")
          patch.isMuted = raw.patch.isMuted;
        if (typeof raw.patch.isCameraOff === "boolean")
          patch.isCameraOff = raw.patch.isCameraOff;
        if (typeof raw.patch.isScreenSharing === "boolean")
          patch.isScreenSharing = raw.patch.isScreenSharing;
        if (typeof raw.patch.isHandRaised === "boolean")
          patch.isHandRaised = raw.patch.isHandRaised;
        if (typeof raw.patch.isSpeaking === "boolean")
          patch.isSpeaking = raw.patch.isSpeaking;
        if (typeof raw.patch.name === "string")
          patch.name = sanitizeSafeText(raw.patch.name, 60);
        return { type: "PEER_STATE_UPDATE", participantId: pid, patch };
      }
      case "MEDIA_SYNC": {
        const pid = sanitizeSafeText(raw.participantId, 64);
        if (!pid) return null;
        return {
          type: "MEDIA_SYNC",
          participantId: pid,
          hasAudio: Boolean(raw.hasAudio),
          hasVideo: Boolean(raw.hasVideo),
        };
      }
      case "ROOM_LOCK_STATE":
        return { type: "ROOM_LOCK_STATE", locked: Boolean(raw.locked) };
      case "ROOM_LOCKED_REJECT":
        return {
          type: "ROOM_LOCKED_REJECT",
          reason:
            sanitizeSafeText(raw.reason, 160) ||
            "Sala trancada pelo organizador.",
        };
      case "HOST_MUTE_ALL":
        return {
          type: "HOST_MUTE_ALL",
          requestedBy: sanitizeSafeText(raw.requestedBy, 60) || "Organizador",
        };
      case "HOST_MUTE_PEER": {
        const targetId = sanitizeSafeText(raw.targetParticipantId, 64);
        if (!targetId) return null;
        return {
          type: "HOST_MUTE_PEER",
          targetParticipantId: targetId,
          requestedBy: sanitizeSafeText(raw.requestedBy, 60) || "Organizador",
        };
      }
      case "PEER_LEAVE": {
        const pid = sanitizeSafeText(raw.participantId, 64);
        return pid ? { type: "PEER_LEAVE", participantId: pid } : null;
      }
      case "CHAT_MESSAGE": {
        if (!isPrototypeSafeObject(raw.message)) return null;
        const m = raw.message;
        const id = sanitizeSafeText(m.id, 64);
        const senderId = sanitizeSafeText(m.senderId, 64);
        const senderName = sanitizeSafeText(m.senderName, 60);
        const text = sanitizeSafeText(m.text, 2000);
        if (!id || !senderId || !senderName || !text) return null;
        return {
          type: "CHAT_MESSAGE",
          message: {
            id,
            senderId,
            senderName,
            text,
            timestamp: sanitizeSafeText(m.timestamp, 16) || "",
          },
        };
      }
      case "REACTION": {
        const emoji = sanitizeSafeText(raw.emoji, 12);
        const allowedEmojis = new Set(["👍", "❤️", "🎉", "👏", "😂", "😮"]);
        if (!allowedEmojis.has(emoji)) return null;
        return {
          type: "REACTION",
          emoji,
          senderName: sanitizeSafeText(raw.senderName, 60) || "Participante",
        };
      }
      case "CAPTION": {
        if (!isPrototypeSafeObject(raw.entry)) return null;
        const c = raw.entry;
        const id = sanitizeSafeText(c.id, 64);
        const speakerName = sanitizeSafeText(c.speakerName, 60);
        const text = sanitizeSafeText(c.text, 500);
        if (!id || !speakerName || !text) return null;
        return {
          type: "CAPTION",
          entry: {
            id,
            speakerName,
            text,
            timestamp: sanitizeSafeText(c.timestamp, 16) || "",
          },
        };
      }
      case "WEBRTC_SDP": {
        const fromId = sanitizeSafeText(raw.fromId, 64);
        const toId = sanitizeSafeText(raw.toId, 64);
        if (!fromId || !toId || !isPrototypeSafeObject(raw.description))
          return null;
        const sdpType = raw.description.type;
        if (sdpType !== "offer" && sdpType !== "answer") return null;
        const sdp =
          typeof raw.description.sdp === "string"
            ? raw.description.sdp.slice(0, 65_536)
            : "";
        return {
          type: "WEBRTC_SDP",
          fromId,
          toId,
          description: { type: sdpType, sdp },
        };
      }
      case "WEBRTC_ICE": {
        const fromId = sanitizeSafeText(raw.fromId, 64);
        const toId = sanitizeSafeText(raw.toId, 64);
        if (!fromId || !toId || !isPrototypeSafeObject(raw.candidate))
          return null;
        return {
          type: "WEBRTC_ICE",
          fromId,
          toId,
          candidate: raw.candidate as RTCIceCandidateInit,
        };
      }
      default:
        return null;
    }
  }

  private async handleIncomingSignal(data: RoomSignalPayload): Promise<void> {
    if (data.type === "PEER_ANNOUNCE") {
      if (data.participant.id === this.localId) return;

      if (
        this.signalingMode === "local-only" &&
        !data.isReply &&
        this.localParticipantMeta
      ) {
        this.broadcastLocalChannel({
          type: "PEER_ANNOUNCE",
          participant: this.localParticipantMeta,
          isReply: true,
        });
      }

      await this.registerRemoteParticipantAndNegotiate(data.participant);
      return;
    }

    if (data.type === "ROSTER_SYNC") {
      if (typeof data.roomLocked === "boolean") {
        this.roomLocked = data.roomLocked;
        this.onSignalCallback({
          type: "ROOM_LOCK_STATE",
          locked: data.roomLocked,
        });
      }
      for (const peerMeta of data.participants) {
        if (peerMeta.id === this.localId) {
          if (
            this.localParticipantMeta &&
            peerMeta.role !== this.localParticipantMeta.role
          ) {
            this.localParticipantMeta = {
              ...this.localParticipantMeta,
              role: peerMeta.role,
            };
            this.onRoleResolvedCallback?.(peerMeta.role);
          }
        } else {
          await this.registerRemoteParticipantAndNegotiate(peerMeta);
        }
      }
      return;
    }

    if (data.type === "WEBRTC_SDP" && data.toId === this.localId) {
      await this.handleRemoteSdp(data.fromId, data.description);
      return;
    }

    if (data.type === "WEBRTC_ICE" && data.toId === this.localId) {
      await this.handleRemoteIce(data.fromId, data.candidate);
      return;
    }

    if (data.type === "PEER_STATE_UPDATE") {
      const existing = this.knownRoster.get(data.participantId);
      if (existing) {
        this.knownRoster.set(data.participantId, {
          ...existing,
          ...data.patch,
        });
      }
    } else if (data.type === "ROOM_LOCK_STATE") {
      this.roomLocked = data.locked;
    } else if (data.type === "PEER_LEAVE") {
      this.knownRoster.delete(data.participantId);
      const pc = this.peerConnections.get(data.participantId);
      if (pc) {
        try {
          pc.close();
        } catch {
          // ignore
        }
        this.peerConnections.delete(data.participantId);
      }
      this.pendingIceByPeer.delete(data.participantId);
    }

    this.onSignalCallback(data);
  }

  public setRoomLocked(locked: boolean): void {
    this.roomLocked = locked;
    this.broadcast({ type: "ROOM_LOCK_STATE", locked });
  }

  public requestMuteAll(requestedBy: string): void {
    this.broadcast({ type: "HOST_MUTE_ALL", requestedBy });
  }

  public requestMuteParticipant(
    targetParticipantId: string,
    requestedBy: string
  ): void {
    this.broadcast({
      type: "HOST_MUTE_PEER",
      targetParticipantId,
      requestedBy,
    });
  }

  public updateLocalParticipantMeta(
    patch: Partial<Omit<RoomParticipant, "stream" | "isLocal">>
  ): void {
    if (this.localParticipantMeta) {
      this.localParticipantMeta = { ...this.localParticipantMeta, ...patch };
      this.knownRoster.set(this.localId, this.localParticipantMeta);
    }
    this.broadcast({
      type: "PEER_STATE_UPDATE",
      participantId: this.localId,
      patch,
    });
  }

  public updateLocalStream(stream: MediaStream | null): void {
    this.localStream = stream;

    if (this.dummyAudioCtx && this.dummyAudioCtx.state === "suspended") {
      this.dummyAudioCtx.resume().catch(() => {});
    }

    this.peerConnections.forEach((pc, remotePeerId) => {
      const needsRenegotiation = this.syncTracksOnPeerConnection(pc);
      if (needsRenegotiation && pc.signalingState === "stable") {
        this.negotiateOfferWithPeer(remotePeerId, pc);
      }
    });

    const hasRealAudio = !!stream
      ?.getAudioTracks()
      .some((t) => t.readyState === "live" && t.enabled);
    const hasRealVideo = !!stream
      ?.getVideoTracks()
      .some((t) => t.readyState === "live" && t.enabled);

    this.broadcast({
      type: "MEDIA_SYNC",
      participantId: this.localId,
      hasAudio: hasRealAudio,
      hasVideo: hasRealVideo,
    });
  }

  private broadcastLocalChannel(payload: RoomSignalPayload): void {
    try {
      this.channel?.postMessage(payload);
    } catch {
      // ignore
    }
  }

  public broadcast(payload: RoomSignalPayload): void {
    this.broadcastLocalChannel(payload);
    this.sendSignalToServer(payload);
  }

  public disconnect(): void {
    this.isDisconnecting = true;
    this.stopHttpPolling();
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }

    if (this.signalingMode === "http") {
      fetch(getApiEndpoint("/api/signaling/leave"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomCode: this.roomCode,
          peerId: this.localId,
        }),
        keepalive: true,
      }).catch(() => {});
    } else {
      this.broadcast({ type: "PEER_LEAVE", participantId: this.localId });
    }

    if (this.signalingSocket) {
      try {
        this.signalingSocket.close();
      } catch {
        // ignore
      }
      this.signalingSocket = null;
    }

    this.peerConnections.forEach((pc) => {
      try {
        pc.close();
      } catch {
        // ignore
      }
    });
    this.peerConnections.clear();
    this.pendingIceByPeer.clear();

    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        // ignore
      }
      this.channel = null;
    }

    if (this.dummyAudioOsc) {
      try {
        this.dummyAudioOsc.stop();
      } catch {
        // ignore
      }
      this.dummyAudioOsc = null;
    }
    if (this.dummyAudioTrack) {
      this.dummyAudioTrack.stop();
      this.dummyAudioTrack = null;
    }
    if (this.dummyAudioCtx) {
      this.dummyAudioCtx.close().catch(() => {});
      this.dummyAudioCtx = null;
    }
    if (this.dummyVideoTrack) {
      this.dummyVideoTrack.stop();
      this.dummyVideoTrack = null;
    }
  }
}
