import { isViewTier, localViewTiers, videoBudget, type LocalViewInput, type ViewTier } from "./rtc/p2pQuality";
import {
  getApiEndpoint,
  getRoomHostToken,
  getSignalingWebSocketUrl,
} from "@/config/apiClient";
import {
  SlidingWindowRateLimiter,
  isPrototypeSafeObject,
  sanitizeSafeText,
} from "@/domain/securityGuard";

export * from "./rtc/roomTypes";
import type {
  RoomParticipant,
  SharedRoomFile,
  WaitingParticipantMeta,
  RoomSignalPayload,
} from "./rtc/roomTypes";
import {
  MAX_SHARED_FILE_BYTES,
  FILE_CHUNK_RAW_BYTES,
  FILE_CHUNK_MAX_B64_CHARS,
  MAX_INCOMING_FILES_TOTAL,
  MAX_INCOMING_FILES_PER_SENDER,
  INCOMING_FILE_STALE_MS,
  buildFallbackIceServers,
  fetchDynamicIceServers,
  uint8ToBase64,
  base64ToUint8,
  type IncomingFileAssembly,
} from "./rtc/engineHelpers";
export { pickAvatarColor } from "./rtc/engineHelpers";
import { supportsE2ee } from "./rtc/e2ee/keyExchange";
import type { E2eeOutgoing } from "./rtc/e2eeSession";
import { SfuCoordinator } from "./rtc/sfuCoordinator";
import { sdpHasMedia } from "./rtc/transportSwitch";
export { resolveTransportSwitch } from "./rtc/transportSwitch";

/**
 * Motor WebRTC P2P Nativo W3C (100% Próprio):
 * - Sinalização própria (`api-freeting` `/ws` + HTTP fallback) com Token HMAC de Organizador e Sala de Espera.
 * - Credenciais ICE/TURN efêmeras buscadas em `/api/rtc/ice`.
 * - `RTCDataChannel` negociado (`id: 0`) para Chat P2P instantâneo e transferência direta de arquivos até 25 MB.
 * - Simulcast / QoS adaptativo por visibilidade e tamanho da sala.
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
  private waitingRoomEnabled = false;
  private ipRelayPrivacyMode = false;
  private activeIceServers: RTCIceServer[] = buildFallbackIceServers();
  private visiblePeerIds: Set<string> | null = null;
  /** Como cada colega exibe o MEU vídeo (informado por ele no DataChannel). */
  private remoteViewTiers = new Map<string, ViewTier>();
  /** O que eu informei por último a cada colega. */
  private sentViewTiers = new Map<string, ViewTier>();
  private localView: Omit<LocalViewInput, "remoteIds"> = {
    visibleIds: null,
    pinnedId: null,
    screenSharerId: null,
    thumbnailsHidden: false,
    dataSaver: false,
  };
  private signalRateLimiter = new SlidingWindowRateLimiter(120, 2000);

  private signalingSocket: WebSocket | null = null;
  private signalingMode: "ws" | "http" | "local-only" = "local-only";
  private lastSignalingState: "connected" | "reconnecting" | null = null;
  private pollFailures = 0;
  private httpPollTimer: ReturnType<typeof setInterval> | null = null;
  private wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private channel: BroadcastChannel | null = null;

  private peerConnections = new Map<string, RTCPeerConnection>();
  private dataChannels = new Map<string, RTCDataChannel>();
  private pendingIceByPeer = new Map<string, RTCIceCandidateInit[]>();
  private makingOfferForPeer = new Set<string>();
  /** Peers whose connection carries only the DataChannel (on-demand file transfer in SFU mode). */
  private dataOnlyPeers = new Set<string>();
  private sfu: SfuCoordinator;
  private seenChatIds = new Set<string>();
  private incomingFiles = new Map<string, IncomingFileAssembly>();
  /** Segredo da sessão emitido pelo servidor no JOIN (anti-impersonação do peerId público). */
  private peerKey = "";

  private localStream: MediaStream | null = null;
  private dummyAudioCtx: AudioContext | null = null;
  private dummyAudioOsc: OscillatorNode | null = null;
  private dummyAudioTrack: MediaStreamTrack | null = null;
  private dummyVideoTrack: MediaStreamTrack | null = null;
  private isDisconnecting = false;

  private onSignalCallback: (payload: RoomSignalPayload) => void;
  private onRemoteStreamCallback: (peerId: string, stream: MediaStream) => void;
  private onRoleResolvedCallback?: (role: "HOST" | "PARTICIPANT") => void;
  private onFileReceivedCallback?: (file: SharedRoomFile) => void;

  constructor(options: {
    roomCode: string;
    localId: string;
    onSignal: (payload: RoomSignalPayload) => void;
    onRemoteStream: (peerId: string, stream: MediaStream) => void;
    onRoleResolved?: (role: "HOST" | "PARTICIPANT") => void;
    onFileReceived?: (file: SharedRoomFile) => void;
  }) {
    this.roomCode = options.roomCode;
    this.localId = options.localId;
    this.onSignalCallback = options.onSignal;
    this.onRemoteStreamCallback = options.onRemoteStream;
    this.onRoleResolvedCallback = options.onRoleResolved;
    this.onFileReceivedCallback = options.onFileReceived;
    this.sfu = new SfuCoordinator({
      roomCode: this.roomCode,
      localId: this.localId,
      peerKey: () => this.peerKey,
      outboundStream: () => this.buildUnifiedOutboundStream(),
      sendToHub: (signal) => this.sendSignalToServer(signal),
      notice: (kind, fatal) =>
        this.onSignalCallback(
          fatal ? { type: "TRANSPORT_NOTICE", kind, fatal } : { type: "TRANSPORT_NOTICE", kind }
        ),
      state: (mode, e2ee) => this.onSignalCallback({ type: "TRANSPORT_STATE", mode, e2ee }),
      remoteStream: (peerId, stream) => this.onRemoteStreamCallback(peerId, stream),
      remotePeers: () =>
        Array.from(this.knownRoster.values())
          .filter((p) => p.id !== this.localId)
          .map((p) => ({ id: p.id, isScreenSharing: Boolean(p.isScreenSharing) })),
      visiblePeerIds: () => this.visiblePeerIds,
      p2pMediaPeers: () =>
        Array.from(this.peerConnections.entries())
          .filter(([id, pc]) => !this.dataOnlyPeers.has(id) && pc.signalingState !== "closed")
          .map(([id]) => id),
      closeP2pMedia: (peerId) => {
        if (!this.dataOnlyPeers.has(peerId)) this.closePeer(peerId);
      },
      rebuildP2p: () => this.rebuildP2pMesh(),
      deliverChat: (message) => {
        // Marca como visto só depois de decifrar (uma cópia cifrada não bloqueia a original).
        if (this.seenChatIds.has(message.id)) return;
        this.seenChatIds.add(message.id);
        this.onSignalCallback({ type: "CHAT_MESSAGE", message });
      },
      deliverCaption: (entry) => this.onSignalCallback({ type: "CAPTION", entry }),
      leave: () => {
        if (!this.isDisconnecting) this.disconnect();
      },
    });
  }

  /** Modo de transporte atual da sala (P2P direto ou SFU com E2EE). */
  public getTransportMode(): "p2p" | "sfu" {
    return this.sfu.mode;
  }

  /** Fixar/destaque e economia de dados: escolhem a camada do SFU (sem efeito em P2P). */
  public setLayerHints(hints: { pinnedPeerId?: string | null; dataSaver?: boolean }): void {
    this.sfu.setLayerHints(hints);
  }

  private closePeer(peerId: string): void {
    this.remoteViewTiers.delete(peerId);
    this.sentViewTiers.delete(peerId);
    const dc = this.dataChannels.get(peerId);
    if (dc) {
      try {
        dc.close();
      } catch {
        // ignore
      }
      this.dataChannels.delete(peerId);
    }
    const pc = this.peerConnections.get(peerId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // ignore
      }
      this.peerConnections.delete(peerId);
    }
    this.pendingIceByPeer.delete(peerId);
    this.dataOnlyPeers.delete(peerId);
  }

  /** Volta do SFU: refaz a malha P2P com todos (o lado de id menor oferece). */
  private rebuildP2pMesh(): void {
    // Conexões só de dados (arquivo) também saem: cada peer precisa de uma conexão com mídia.
    for (const peerId of Array.from(this.peerConnections.keys())) {
      this.closePeer(peerId);
    }
    for (const peerId of this.knownRoster.keys()) {
      if (peerId === this.localId) continue;
      void this.ensurePeerConnection(peerId, this.isDeterministicOfferInitiator(peerId));
    }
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

    fetchDynamicIceServers()
      .then((servers) => {
        this.activeIceServers = servers;
      })
      .finally(() => {
        if (!this.isDisconnecting) {
          this.initSelfOwnedSignaling(preferHostRole);
        }
      });
  }

  private initBroadcastChannel(): void {
    if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;

    this.channel = new BroadcastChannel(`freeting_room_${this.roomCode}`);
    this.channel.onmessage = async (event: MessageEvent<unknown>) => {
      if (this.isDisconnecting) return;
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

  private emitSignalingState(state: "connected" | "reconnecting"): void {
    if (this.isDisconnecting || this.lastSignalingState === state) return;
    this.lastSignalingState = state;
    this.onSignalCallback({ type: "SIGNALING_STATE", state });
  }

  private captureServerPeerKey(parsed: Record<string, unknown>): void {
    if (typeof parsed.peerKey === "string" && parsed.peerKey) {
      this.peerKey = parsed.peerKey.slice(0, 128);
    }
  }

  private processServerJoinAck(parsed: Record<string, unknown>): void {
    this.captureServerPeerKey(parsed);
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

    const lockedVal =
      typeof parsed.roomLocked === "boolean"
        ? parsed.roomLocked
        : typeof parsed.locked === "boolean"
          ? parsed.locked
          : undefined;
    if (typeof lockedVal === "boolean") {
      this.roomLocked = lockedVal;
      this.onSignalCallback({
        type: "ROOM_LOCK_STATE",
        locked: lockedVal,
      });
    }

    if (typeof parsed.waitingRoomEnabled === "boolean") {
      this.waitingRoomEnabled = parsed.waitingRoomEnabled;
      this.onSignalCallback({
        type: "WAITING_ROOM_STATE",
        enabled: parsed.waitingRoomEnabled,
      });
    }

    if (Array.isArray(parsed.waitingList)) {
      const cleanWaiting = this.sanitizeParticipantArray(parsed.waitingList);
      this.onSignalCallback({
        type: "WAITING_LIST_SYNC",
        waitingList: cleanWaiting,
        waitingRoomEnabled: this.waitingRoomEnabled,
      });
    }

    // Caso estivesse aguardando na Sala de Espera, notifica liberação
    this.onSignalCallback({
      type: "WAITING_ROOM_HOLD",
      waitingRoomEnabled: false,
    });

    // Sala em SFU (ou reentrada após queda do socket em SFU): decide antes de abrir P2P.
    if (!this.sfu.onJoinAck(parsed.transportMode === "sfu" ? "sfu" : "p2p")) return;
    if (this.isDisconnecting) return;

    if (Array.isArray(parsed.participants)) {
      for (const rawPeer of parsed.participants) {
        const wrapped = this.sanitizeIncomingSignal({
          type: "PEER_ANNOUNCE",
          participant: rawPeer,
          isReply: true,
        });
        if (wrapped && wrapped.type === "PEER_ANNOUNCE") {
          void this.registerRemoteParticipantAndNegotiate(wrapped.participant);
        }
      }
    }
  }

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
          void this.initHttpSignalingFallback(preferHostRole);
        }
      }, 4000);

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
        this.emitSignalingState("connected");
        this.stopHttpPolling();

        ws.send(
          JSON.stringify({
            action: "JOIN_ROOM",
            roomCode: this.roomCode,
            preferHost: preferHostRole,
            hostToken: getRoomHostToken(this.roomCode),
            peerKey: this.peerKey || undefined,
            participant: this.localParticipantMeta,
            capabilities: { e2ee: supportsE2ee() },
            transport: this.sfu.mode === "sfu" ? "sfu" : undefined,
          })
        );
      };

      ws.onmessage = async (ev) => {
        if (this.isDisconnecting || typeof ev.data !== "string") return;
        try {
          const parsed: unknown = JSON.parse(ev.data);
          if (!isPrototypeSafeObject(parsed)) return;

          if (parsed.type === "JOIN_ACK") {
            this.processServerJoinAck(parsed);
            return;
          }

          if (parsed.type === "WAITING_ROOM_HOLD") {
            this.captureServerPeerKey(parsed);
            this.onSignalCallback({
              type: "WAITING_ROOM_HOLD",
              waitingRoomEnabled: true,
            });
            return;
          }

          if (parsed.type === "WAITING_ROOM_REJECTED") {
            this.onSignalCallback({
              type: "WAITING_ROOM_REJECTED",
              reason:
                sanitizeSafeText(parsed.reason, 180) ||
                "Sua entrada foi recusada pelo organizador.",
            });
            return;
          }

          if (this.sfu.handleHubMessage(parsed)) return;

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
          void this.initHttpSignalingFallback(preferHostRole);
        }
      };

      ws.onclose = () => {
        if (this.signalingSocket === ws) {
          this.signalingSocket = null;
        }
        if (!this.isDisconnecting && opened) {
          this.signalingMode = "local-only";
          this.emitSignalingState("reconnecting");
          this.wsReconnectTimer = setTimeout(() => {
            if (!this.isDisconnecting) {
              this.initSelfOwnedSignaling(preferHostRole);
            }
          }, 2500);
        }
      };
    } catch {
      void this.initHttpSignalingFallback(preferHostRole);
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
          hostToken: getRoomHostToken(this.roomCode),
          peerKey: this.peerKey || undefined,
          participant: this.localParticipantMeta,
          capabilities: { e2ee: supportsE2ee() },
          transport: this.sfu.mode === "sfu" ? "sfu" : undefined,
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
      this.pollFailures = 0;
      this.emitSignalingState("connected");
      this.captureServerPeerKey(data);
      if (data.status === "WAITING_APPROVAL") {
        this.onSignalCallback({
          type: "WAITING_ROOM_HOLD",
          waitingRoomEnabled: true,
        });
      } else {
        this.processServerJoinAck(data);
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
          const pollRes = await fetch(pollUrl, {
            cache: "no-store",
            headers: { "X-Peer-Key": this.peerKey },
          });
          if (!pollRes.ok) {
            if (++this.pollFailures >= 3) this.emitSignalingState("reconnecting");
            return;
          }
          this.pollFailures = 0;
          this.emitSignalingState("connected");
          const pollJson = await pollRes.json();
          if (Array.isArray(pollJson.messages)) {
            for (const msg of pollJson.messages) {
              if (isPrototypeSafeObject(msg) && msg.type === "JOIN_ACK") {
                this.processServerJoinAck(msg);
                continue;
              }
              if (
                isPrototypeSafeObject(msg) &&
                msg.type === "WAITING_ROOM_REJECTED"
              ) {
                this.onSignalCallback({
                  type: "WAITING_ROOM_REJECTED",
                  reason:
                    sanitizeSafeText(msg.reason, 180) ||
                    "Sua entrada foi recusada pelo organizador.",
                });
                continue;
              }
              if (isPrototypeSafeObject(msg) && this.sfu.handleHubMessage(msg)) {
                continue;
              }
              const sanitized = this.sanitizeIncomingSignal(msg);
              if (sanitized) {
                await this.handleIncomingSignal(sanitized);
              }
            }
          }
        } catch {
          // falhas isoladas são normais; 3 seguidas indicam queda real
          if (++this.pollFailures >= 3) this.emitSignalingState("reconnecting");
        }
      }, 900);
    } catch {
      this.signalingMode = "local-only";
      this.emitSignalingState("reconnecting");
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

  private sendSignalToServer(payload: RoomSignalPayload | E2eeOutgoing): void {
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
          peerKey: this.peerKey,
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

  private setupPeerDataChannel(remotePeerId: string, pc: RTCPeerConnection): void {
    try {
      const dc = pc.createDataChannel("freeting-data", {
        negotiated: true,
        id: 0,
        ordered: true,
      });
      dc.bufferedAmountLowThreshold = 65_536;

      dc.onopen = () => {
        this.sentViewTiers.delete(remotePeerId);
        this.publishViewTiers();
      };

      dc.onmessage = (ev) => {
        if (this.isDisconnecting || typeof ev.data !== "string") return;
        this.handleDataChannelPacket(remotePeerId, ev.data);
      };

      dc.onclose = () => {
        if (this.dataChannels.get(remotePeerId) === dc) {
          this.dataChannels.delete(remotePeerId);
          // Conexão sob demanda (arquivo em SFU): acabou o canal, acaba a conexão.
          if (this.dataOnlyPeers.has(remotePeerId) && this.peerConnections.get(remotePeerId) === pc) {
            this.closePeer(remotePeerId);
            // Sala em P2P: esse peer precisa da conexão com mídia de volta.
            if (
              !this.isDisconnecting &&
              this.sfu.needsMediaAfterDataOnly() &&
              this.knownRoster.has(remotePeerId)
            ) {
              void this.ensurePeerConnection(
                remotePeerId,
                this.isDeterministicOfferInitiator(remotePeerId)
              );
            }
          }
        }
      };

      this.dataChannels.set(remotePeerId, dc);
    } catch {
      // Alguns ambientes restritos podem não suportar DataChannel negociado
    }
  }

  private handleDataChannelPacket(fromPeerId: string, rawJson: string): void {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (!isPrototypeSafeObject(parsed) || typeof parsed.kind !== "string") {
        return;
      }

      if (parsed.kind === "VIEW_TIER") {
        if (!isViewTier(parsed.tier)) return;
        if (this.remoteViewTiers.get(fromPeerId) === parsed.tier) return;
        this.remoteViewTiers.set(fromPeerId, parsed.tier);
        this.applyAdaptivePeerQoS(this.peerConnections.get(fromPeerId), fromPeerId);
        return;
      }

      if (parsed.kind === "P2P_CHAT") {
        const wrapped = this.sanitizeIncomingSignal({
          type: "CHAT_MESSAGE",
          message: parsed.message,
        });
        if (wrapped && wrapped.type === "CHAT_MESSAGE") {
          if (this.seenChatIds.has(wrapped.message.id)) return;
          this.seenChatIds.add(wrapped.message.id);
          this.onSignalCallback(wrapped);
        }
        return;
      }

      if (parsed.kind === "FILE_META") {
        const fileId = sanitizeSafeText(parsed.fileId, 64);
        const fileName = sanitizeSafeText(parsed.fileName, 140) || "arquivo";
        const mimeType =
          sanitizeSafeText(parsed.mimeType, 80) || "application/octet-stream";
        const sizeBytes = Number(parsed.sizeBytes || 0);
        const totalChunks = Number(parsed.totalChunks || 0);
        const senderName =
          this.knownRoster.get(fromPeerId)?.name ||
          sanitizeSafeText(parsed.senderName, 60) ||
          "Participante";

        if (
          !fileId ||
          sizeBytes <= 0 ||
          sizeBytes > MAX_SHARED_FILE_BYTES ||
          totalChunks <= 0 ||
          totalChunks !== Math.ceil(sizeBytes / FILE_CHUNK_RAW_BYTES)
        ) {
          return;
        }

        // A chave inclui o remetente: outro peer não consegue sobrescrever nem injetar
        // chunks numa transferência que não é dele.
        const assemblyKey = `${fromPeerId}:${fileId}`;
        const now = Date.now();
        let fromSender = 0;
        for (const [key, a] of this.incomingFiles) {
          if (now - a.startedAtMs > INCOMING_FILE_STALE_MS) {
            this.incomingFiles.delete(key);
          } else if (a.senderId === fromPeerId) {
            fromSender++;
          }
        }
        if (
          this.incomingFiles.has(assemblyKey) ||
          fromSender >= MAX_INCOMING_FILES_PER_SENDER ||
          this.incomingFiles.size >= MAX_INCOMING_FILES_TOTAL
        ) {
          return;
        }

        this.incomingFiles.set(assemblyKey, {
          id: fileId,
          senderId: fromPeerId,
          senderName,
          fileName,
          mimeType,
          sizeBytes,
          totalChunks,
          receivedChunks: new Map(),
          receivedBytes: 0,
          startedAtMs: now,
          timestamp:
            sanitizeSafeText(parsed.timestamp, 16) ||
            new Date().toLocaleTimeString("pt-BR", {
              hour: "2-digit",
              minute: "2-digit",
            }),
        });
        return;
      }

      if (parsed.kind === "FILE_CHUNK") {
        const fileId = sanitizeSafeText(parsed.fileId, 64);
        const index = Number(parsed.index);
        const b64 = typeof parsed.data === "string" ? parsed.data : "";
        const assemblyKey = `${fromPeerId}:${fileId}`;
        const assembly = this.incomingFiles.get(assemblyKey);
        if (
          !assembly ||
          !Number.isInteger(index) ||
          index < 0 ||
          index >= assembly.totalChunks ||
          !b64 ||
          b64.length > FILE_CHUNK_MAX_B64_CHARS ||
          assembly.receivedChunks.has(index)
        ) {
          return;
        }

        const chunkBytes = base64ToUint8(b64);
        assembly.receivedBytes += chunkBytes.byteLength;
        if (assembly.receivedBytes > assembly.sizeBytes) {
          // Mais dados do que o declarado no FILE_META: descarta para não estourar memória
          this.incomingFiles.delete(assemblyKey);
          return;
        }
        assembly.receivedChunks.set(index, chunkBytes);

        if (assembly.receivedChunks.size === assembly.totalChunks) {
          this.incomingFiles.delete(assemblyKey);
          if (assembly.receivedBytes !== assembly.sizeBytes) return;
          const orderedParts: BlobPart[] = [];
          for (let i = 0; i < assembly.totalChunks; i++) {
            const part = assembly.receivedChunks.get(i);
            if (!part) return;
            orderedParts.push(part.buffer.slice(
              part.byteOffset,
              part.byteOffset + part.byteLength
            ) as ArrayBuffer);
          }
          // Sempre binário: um arquivo "text/html" vindo de outra pessoa, aberto numa aba,
          // rodaria como página do próprio FREETING (XSS). Assim o navegador só baixa.
          const blob = new Blob(orderedParts, { type: "application/octet-stream" });
          const blobUrl = URL.createObjectURL(blob);
          this.onFileReceivedCallback?.({
            id: assembly.id,
            senderId: assembly.senderId,
            senderName: assembly.senderName,
            fileName: assembly.fileName,
            mimeType: assembly.mimeType,
            sizeBytes: blob.size || assembly.sizeBytes,
            timestamp: assembly.timestamp,
            blobUrl,
          });
        }
      }
    } catch {
      // ignore malformed DataChannel packet
    }
  }

  /**
   * Transfere um arquivo (até 25 MB) diretamente de navegador para navegador
   * via `RTCDataChannel` criptografado (`DTLS`), sem salvar nada em servidor.
   */
  public async sendFileToRoom(
    file: File,
    senderName: string,
    onProgress?: (percent: number) => void
  ): Promise<{ ok: boolean; sharedFile?: SharedRoomFile; error?: string }> {
    if (file.size <= 0) {
      return { ok: false, error: "O arquivo selecionado está vazio." };
    }
    if (file.size > MAX_SHARED_FILE_BYTES) {
      return {
        ok: false,
        error: "Tamanho máximo permitido para envio P2P é 25 MB.",
      };
    }

    // Em SFU não há malha P2P: abre uma conexão só de dados com cada destinatário e fecha ao terminar.
    const onDemandPeers =
      this.sfu.mode === "sfu" ? await this.openOnDemandFileChannels() : [];
    const openChannels = Array.from(this.dataChannels.values()).filter(
      (dc) => dc.readyState === "open"
    );

    const fileId = `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const timestamp = new Date().toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
    const buffer = new Uint8Array(await file.arrayBuffer());
    const totalChunks = Math.ceil(buffer.length / FILE_CHUNK_RAW_BYTES);

    const metaPacket = JSON.stringify({
      kind: "FILE_META",
      fileId,
      fileName: file.name.slice(0, 140),
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
      totalChunks,
      senderName,
      timestamp,
    });

    for (const dc of openChannels) {
      try {
        dc.send(metaPacket);
      } catch {
        // ignore closed channel
      }
    }

    for (let index = 0; index < totalChunks; index++) {
      const start = index * FILE_CHUNK_RAW_BYTES;
      const slice = buffer.subarray(start, start + FILE_CHUNK_RAW_BYTES);
      const chunkPacket = JSON.stringify({
        kind: "FILE_CHUNK",
        fileId,
        index,
        data: uint8ToBase64(slice),
      });

      for (const dc of openChannels) {
        if (dc.readyState !== "open") continue;
        if (dc.bufferedAmount > 262_144) {
          await new Promise<void>((resolve) => {
            const onLow = () => {
              dc.removeEventListener("bufferedamountlow", onLow);
              resolve();
            };
            dc.addEventListener("bufferedamountlow", onLow);
            setTimeout(() => {
              dc.removeEventListener("bufferedamountlow", onLow);
              resolve();
            }, 250);
          });
        }
        try {
          dc.send(chunkPacket);
        } catch {
          // ignore
        }
      }

      if (onProgress && (index % 4 === 0 || index === totalChunks - 1)) {
        onProgress(Math.round(((index + 1) / totalChunks) * 100));
      }
    }

    if (onDemandPeers.length > 0) void this.closeOnDemandFileChannels(onDemandPeers);

    const localShared: SharedRoomFile = {
      id: fileId,
      senderId: this.localId,
      senderName,
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
      timestamp,
      blobUrl: URL.createObjectURL(file),
    };

    return { ok: true, sharedFile: localShared };
  }

  /** SFU: DataChannel P2P sob demanda com cada peer que ainda não tem um canal aberto. */
  private async openOnDemandFileChannels(): Promise<string[]> {
    const peers = Array.from(this.knownRoster.keys()).filter(
      (id) => id !== this.localId && this.dataChannels.get(id)?.readyState !== "open"
    );
    const opened = await Promise.all(
      peers.map(async (peerId) => {
        this.closePeer(peerId); // conexão P2P antiga (já sem mídia) não serve
        await this.ensurePeerConnection(peerId, true, true);
        const dc = this.dataChannels.get(peerId);
        if (!dc) return null;
        const ok = await new Promise<boolean>((resolve) => {
          if (dc.readyState === "open") return resolve(true);
          const timer = setTimeout(() => resolve(false), 15_000);
          dc.addEventListener("open", () => {
            clearTimeout(timer);
            resolve(true);
          });
          dc.addEventListener("close", () => {
            clearTimeout(timer);
            resolve(false);
          });
        });
        if (!ok) {
          this.closePeer(peerId);
          return null;
        }
        return peerId;
      })
    );
    return opened.filter((id): id is string => id !== null);
  }

  /** Fecha as conexões sob demanda depois que o buffer do canal esvaziar. */
  private async closeOnDemandFileChannels(peerIds: string[]): Promise<void> {
    const deadline = Date.now() + 30_000;
    for (const peerId of peerIds) {
      const dc = this.dataChannels.get(peerId);
      while (dc && dc.readyState === "open" && dc.bufferedAmount > 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    await new Promise((r) => setTimeout(r, 500));
    for (const peerId of peerIds) {
      if (this.dataOnlyPeers.has(peerId)) this.closePeer(peerId);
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

    if (this.sfu.mode === "sfu") {
      this.sfu.refreshLayers();
      return;
    }
    await this.ensurePeerConnection(
      participant.id,
      this.isDeterministicOfferInitiator(participant.id)
    );
  }

  private async ensurePeerConnection(
    remotePeerId: string,
    shouldCreateOffer: boolean,
    dataOnly = false
  ): Promise<RTCPeerConnection | null> {
    if (typeof window === "undefined" || !("RTCPeerConnection" in window)) {
      return null;
    }

    const existing = this.peerConnections.get(remotePeerId);
    if (existing && existing.signalingState !== "closed") {
      if (!this.dataOnlyPeers.has(remotePeerId)) {
        this.syncTracksOnPeerConnection(existing, remotePeerId);
      }
      return existing;
    }
    if (dataOnly) this.dataOnlyPeers.add(remotePeerId);
    else this.dataOnlyPeers.delete(remotePeerId);

    const pc = new RTCPeerConnection({
      iceServers: this.activeIceServers,
      iceCandidatePoolSize: 4,
      ...(this.ipRelayPrivacyMode
        ? { iceTransportPolicy: "relay" as RTCIceTransportPolicy }
        : {}),
    });
    this.peerConnections.set(remotePeerId, pc);
    this.setupPeerDataChannel(remotePeerId, pc);

    const outbound = dataOnly ? new MediaStream() : this.buildUnifiedOutboundStream();
    const audioTrack = outbound.getAudioTracks()[0] || null;
    const videoTrack = outbound.getVideoTracks()[0] || null;

    if (audioTrack) {
      pc.addTrack(audioTrack, outbound);
    }

    if (videoTrack) {
      // Habilita Simulcast multi-camada quando suportado por addTransceiver
      let addedViaSimulcast = false;
      if (typeof pc.addTransceiver === "function") {
        try {
          pc.addTransceiver(videoTrack, {
            direction: "sendrecv",
            streams: [outbound],
            sendEncodings: [
              { rid: "low", maxBitrate: 160_000, scaleResolutionDownBy: 4 },
              { rid: "mid", maxBitrate: 520_000, scaleResolutionDownBy: 2 },
              { rid: "high", maxBitrate: 1_500_000, scaleResolutionDownBy: 1 },
            ],
          });
          addedViaSimulcast = true;
        } catch {
          addedViaSimulcast = false;
        }
      }
      if (!addedViaSimulcast) {
        pc.addTrack(videoTrack, outbound);
      }
    }

    if (!dataOnly) this.applyAdaptivePeerQoS(pc, remotePeerId);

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

    // Renegociação: faixas criadas antes da oferta do outro lado (addTransceiver) não são
    // reaproveitadas pelo navegador ao responder, e ficam sem negociar. O navegador avisa com
    // "negotiationneeded"; sem tratar isso, a câmera de quem respondeu nunca chegava ao outro.
    // A oferta inicial é de quem chama ensurePeerConnection com shouldCreateOffer; aqui só
    // renegociamos depois que a conexão já teve uma negociação completa.
    pc.onnegotiationneeded = () => {
      if (this.isDisconnecting) return;
      if (!pc.remoteDescription || pc.signalingState !== "stable") return;
      void this.negotiateOfferWithPeer(remotePeerId, pc);
    };

    pc.ontrack = (ev) => {
      if (this.isDisconnecting || dataOnly) return;
      // Em SFU, a mídia do SFU já substituiu a deste peer: não volta para a P2P que vai fechar.
      if (this.sfu.hasSfuStream(remotePeerId)) return;
      this.sfu.onP2pMedia(remotePeerId);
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
    // Oferta sem áudio/vídeo = conexão sob demanda só para arquivo (modo SFU).
    // Uma conexão de mídia antiga com esse peer não serve mais: troca pela nova.
    const dataOnly = description.type === "offer" && !sdpHasMedia(description.sdp || "");
    if (dataOnly && this.peerConnections.has(fromId) && !this.dataOnlyPeers.has(fromId)) {
      this.closePeer(fromId);
    }
    const pc = await this.ensurePeerConnection(fromId, false, dataOnly);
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
        if (!this.dataOnlyPeers.has(fromId)) this.syncTracksOnPeerConnection(pc, fromId);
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
    pc: RTCPeerConnection | null | undefined,
    remotePeerId?: string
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
    this.applyAdaptivePeerQoS(pc, remotePeerId);
    return needsRenegotiation;
  }

  /**
   * Informa quais participantes estão visíveis na página atual da grade
   * para otimizar banda em salas maiores (> 5 pessoas).
   */
  public setVisiblePeerIds(peerIds: string[] | null): void {
    this.visiblePeerIds = peerIds ? new Set(peerIds) : null;
    this.localView = { ...this.localView, visibleIds: this.visiblePeerIds };
    this.publishViewTiers();
    this.refreshAllPeersQoS();
    this.sfu.refreshLayers();
  }

  /**
   * Como a tela local está organizada (fixado, apresentação, miniaturas ocultas,
   * economia de dados). Cada colega recebe o nível em que é exibido aqui, para
   * mandar o vídeo na qualidade que de fato aparece.
   */
  public setLocalView(view: {
    pinnedId: string | null;
    screenSharerId: string | null;
    thumbnailsHidden: boolean;
    dataSaver: boolean;
  }): void {
    this.localView = { ...this.localView, ...view };
    this.publishViewTiers();
  }

  private publishViewTiers(): void {
    if (this.isDisconnecting) return;
    const remoteIds = Array.from(this.knownRoster.keys()).filter((id) => id !== this.localId);
    const tiers = localViewTiers({ ...this.localView, remoteIds });
    for (const [peerId, tier] of tiers) {
      if (this.sentViewTiers.get(peerId) === tier) continue;
      const dc = this.dataChannels.get(peerId);
      if (!dc || dc.readyState !== "open" || this.dataOnlyPeers.has(peerId)) continue;
      try {
        dc.send(JSON.stringify({ kind: "VIEW_TIER", tier }));
        this.sentViewTiers.set(peerId, tier);
      } catch {
        // canal fechando: o onopen da próxima conexão reenvia
      }
    }
  }

  private applyAdaptivePeerQoS(
    pc: RTCPeerConnection | null | undefined,
    remotePeerId?: string
  ): void {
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
    // Quem recebe diz como me exibe; sem aviso (versão antiga), vale só o tamanho da sala.
    const tier = remotePeerId ? this.remoteViewTiers.get(remotePeerId) ?? null : null;
    const vb = videoBudget({ totalPeers, tier, sharingScreen: isSharingScreen });
    const maxVideoBitrate = vb.maxBitrate;
    const maxVideoFramerate = vb.maxFramerate;
    const scaleDown = vb.scaleResolutionDownBy;
    const isOffPagePeer = !vb.active;

    pc.getSenders().forEach((sender) => {
      const kind = sender.track?.kind;
      if (!kind || typeof sender.getParameters !== "function") return;

      try {
        const params = sender.getParameters() as RTCRtpSendParameters & {
          degradationPreference?:
            | "maintain-framerate"
            | "maintain-resolution"
            | "balanced";
        };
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
          params.degradationPreference = isSharingScreen
            ? "maintain-resolution"
            : "maintain-framerate";

          if (sender.track && "contentHint" in sender.track) {
            try {
              sender.track.contentHint = isSharingScreen ? "detail" : "motion";
            } catch {
              // ignore
            }
          }

          if (params.encodings.length >= 3) {
            // Camadas Simulcast [low, mid, high]
            params.encodings[0].active = vb.active;
            params.encodings[0].maxBitrate = 150_000;
            params.encodings[0].maxFramerate = 15;
            params.encodings[1].maxBitrate = Math.min(520_000, maxVideoBitrate);
            params.encodings[1].maxFramerate = maxVideoFramerate;
            params.encodings[1].active = !isOffPagePeer;
            params.encodings[2].maxBitrate = maxVideoBitrate;
            params.encodings[2].maxFramerate = maxVideoFramerate;
            params.encodings[2].active = !isOffPagePeer && totalPeers < 9;
          } else {
            params.encodings[0].active = vb.active;
            if (vb.active) {
              params.encodings[0].maxBitrate = maxVideoBitrate;
              params.encodings[0].maxFramerate = maxVideoFramerate;
              params.encodings[0].scaleResolutionDownBy = scaleDown;
            }
          }
        }
        if (kind === "video" && this.sfu.videoCapped) {
          // Volta do LiveKit por indisponibilidade: vídeo de saída no equivalente à camada baixa.
          params.encodings[0].maxBitrate = 150_000;
          params.encodings[0].scaleResolutionDownBy = 4;
          for (let i = 1; i < params.encodings.length; i++) {
            params.encodings[i].active = false;
          }
        }
        sender.setParameters(params).catch(() => {});
      } catch {
        // ignore browser-specific constraints
      }
    });
  }

  public refreshAllPeersQoS(): void {
    this.peerConnections.forEach((pc, peerId) =>
      this.applyAdaptivePeerQoS(pc, peerId)
    );
  }

  private sanitizeParticipantArray(rawList: unknown[]): WaitingParticipantMeta[] {
    const out: WaitingParticipantMeta[] = [];
    for (const item of rawList.slice(0, 80)) {
      if (!isPrototypeSafeObject(item)) continue;
      const id = sanitizeSafeText(item.id, 64);
      const name = sanitizeSafeText(item.name, 60);
      if (!id || !name) continue;
      out.push({
        id,
        name,
        role: item.role === "HOST" ? "HOST" : "PARTICIPANT",
        isSimulated: Boolean(item.isSimulated),
        isMuted: Boolean(item.isMuted),
        isCameraOff: Boolean(item.isCameraOff),
        isScreenSharing: Boolean(item.isScreenSharing),
        isHandRaised: Boolean(item.isHandRaised),
        isSpeaking: Boolean(item.isSpeaking),
        isRecording: Boolean(item.isRecording),
        avatarColor: /^#[0-9a-fA-F]{6}$/.test(String(item.avatarColor || ""))
          ? String(item.avatarColor)
          : "#059669",
        joinedAtIso:
          sanitizeSafeText(item.joinedAtIso, 40) || new Date().toISOString(),
      });
    }
    return out;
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
        const list = this.sanitizeParticipantArray([raw.participant]);
        if (!list[0]) return null;
        return {
          type: "PEER_ANNOUNCE",
          isReply: Boolean(raw.isReply),
          participant: list[0],
        };
      }
      case "ROSTER_SYNC": {
        if (!Array.isArray(raw.participants) || raw.participants.length > 100) {
          return null;
        }
        return {
          type: "ROSTER_SYNC",
          participants: this.sanitizeParticipantArray(raw.participants),
          roomLocked:
            typeof raw.roomLocked === "boolean" ? raw.roomLocked : undefined,
          waitingRoomEnabled:
            typeof raw.waitingRoomEnabled === "boolean"
              ? raw.waitingRoomEnabled
              : undefined,
        };
      }
      case "WAITING_ROOM_STATE":
        return {
          type: "WAITING_ROOM_STATE",
          enabled: Boolean(raw.enabled),
        };
      case "WAITING_LIST_SYNC":
        return {
          type: "WAITING_LIST_SYNC",
          waitingList: Array.isArray(raw.waitingList)
            ? this.sanitizeParticipantArray(raw.waitingList)
            : [],
          waitingRoomEnabled: Boolean(raw.waitingRoomEnabled),
        };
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
        if (typeof raw.patch.isRecording === "boolean")
          patch.isRecording = raw.patch.isRecording;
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
    if (data.type === "CHAT_MESSAGE") {
      if (this.seenChatIds.has(data.message.id)) return;
      if (this.sfu.isSealedChat(data.message)) {
        this.sfu.receiveSealedChat(data.message);
        return;
      }
      this.seenChatIds.add(data.message.id);
    }

    if (data.type === "CAPTION" && this.sfu.isSealedCaption(data.entry)) {
      this.sfu.receiveSealedCaption(data.entry);
      return;
    }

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
      if (typeof data.waitingRoomEnabled === "boolean") {
        this.waitingRoomEnabled = data.waitingRoomEnabled;
        this.onSignalCallback({
          type: "WAITING_ROOM_STATE",
          enabled: data.waitingRoomEnabled,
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
        if (typeof data.patch.isScreenSharing === "boolean") {
          this.sfu.refreshLayers();
        }
      }
    } else if (data.type === "ROOM_LOCK_STATE") {
      this.roomLocked = data.locked;
    } else if (data.type === "WAITING_ROOM_STATE") {
      this.waitingRoomEnabled = data.enabled;
    } else if (data.type === "PEER_LEAVE") {
      this.knownRoster.delete(data.participantId);
      this.closePeer(data.participantId);
      this.sfu.onPeerLeft(data.participantId);
    }

    this.onSignalCallback(data);
  }

  public setRoomLocked(locked: boolean): void {
    this.roomLocked = locked;
    this.broadcast({ type: "ROOM_LOCK_STATE", locked });
  }

  public setWaitingRoomEnabled(enabled: boolean): void {
    this.waitingRoomEnabled = enabled;
    this.broadcast({ type: "WAITING_ROOM_STATE", enabled });
  }

  public admitWaitingParticipant(
    targetParticipantId: string,
    admit: boolean
  ): void {
    this.sendSignalToServer({
      type: "HOST_ADMIT_PEER",
      targetParticipantId,
      admit,
    });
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
      if (this.dataOnlyPeers.has(remotePeerId)) return;
      const needsRenegotiation = this.syncTracksOnPeerConnection(
        pc,
        remotePeerId
      );
      if (needsRenegotiation && pc.signalingState === "stable") {
        void this.negotiateOfferWithPeer(remotePeerId, pc);
      }
    });
    this.sfu.onLocalStreamChanged();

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
    if (payload.type === "CHAT_MESSAGE") {
      this.seenChatIds.add(payload.message.id);
      const p2pPacket = JSON.stringify({
        kind: "P2P_CHAT",
        message: payload.message,
      });
      for (const dc of this.dataChannels.values()) {
        if (dc.readyState === "open") {
          try {
            dc.send(p2pPacket);
          } catch {
            // fallback server delivery below also covers peers in negotiation
          }
        }
      }
    }

    this.broadcastLocalChannel(payload);
    if (payload.type === "CHAT_MESSAGE" && this.sfu.mode === "sfu") {
      // Em SFU o chat passa pelo hub cifrado com a chave da sala (nunca em claro).
      this.sfu.sendChat(payload.message);
      return;
    }
    if (payload.type === "CAPTION" && this.sfu.mode === "sfu") {
      // Legendas (fala transcrita) também só saem cifradas em SFU.
      this.sfu.sendCaption(payload.entry);
      return;
    }
    this.sendSignalToServer(payload);
  }

  public disconnect(): void {
    this.isDisconnecting = true;
    this.sfu.dispose();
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
          peerKey: this.peerKey,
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

    this.dataChannels.forEach((dc) => {
      try {
        dc.close();
      } catch {
        // ignore
      }
    });
    this.dataChannels.clear();
    this.incomingFiles.clear();

    this.peerConnections.forEach((pc) => {
      try {
        pc.close();
      } catch {
        // ignore
      }
    });
    this.peerConnections.clear();
    this.pendingIceByPeer.clear();
    this.dataOnlyPeers.clear();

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
