/**
 * SFU side of the room engine: reacts to the hub's transport messages, owns the
 * E2eeSession + SfuTransport pair, and runs the make-before-break handover in
 * both directions. The engine keeps the P2P mesh and talks to this class through
 * `SfuHost`. With no SFU configured on the api the hub never sends any of these
 * messages, so nothing here runs and P2P behaves exactly as before.
 */
import { supportsE2ee } from "./e2ee/keyExchange";
import type { MediaKind } from "./e2ee/frameCrypto";
import {
  E2eeSession,
  createWorkerKeySink,
  type E2eeOutgoing,
  type E2eeSignal,
  type KeySink,
} from "./e2eeSession";
import { pickRid, type Rid } from "./layerPolicy";
import type { RoomCaptionEntry, RoomChatMessage, TransportMode, TransportNoticeKind } from "./roomTypes";
import { SfuTransport } from "./sfuTransport";
import {
  MAX_SEALED_CAPTION_CHARS,
  MAX_SEALED_CHAT_CHARS,
  SEALED_CHAT_PREFIX,
  openChatText,
  resolveTransportSwitch,
  sealChatText,
} from "./transportSwitch";

/** How long a handover keeps the old path when the new one has not delivered media. */
export const MAKE_BEFORE_BREAK_MS = 8000;
/** Delay before the single retry of a failed SFU start while the room is on the SFU. */
export const SFU_RETRY_MS = 3000;
const MAX_PENDING_CHATS = 50;
const PENDING_CHAT_TTL_MS = 30_000;

export interface SfuHost {
  readonly roomCode: string;
  readonly localId: string;
  peerKey(): string;
  iceServers(): RTCIceServer[];
  outboundStream(): MediaStream;
  /** Sends a signal to the hub only (never to the local BroadcastChannel). */
  sendToHub(
    signal:
      | E2eeOutgoing
      | { type: "CHAT_MESSAGE"; message: RoomChatMessage }
      | { type: "CAPTION"; entry: RoomCaptionEntry }
  ): void;
  /** `fatal`: the call cannot go on and the UI leaves through its normal path. */
  notice(kind: TransportNoticeKind, fatal?: boolean): void;
  /** Room mode and whether an E2EE key is installed; only called when either changes. */
  state?(mode: TransportMode, e2ee: boolean): void;
  remoteStream(peerId: string, stream: MediaStream): void;
  remotePeers(): { id: string; isScreenSharing: boolean }[];
  visiblePeerIds(): Set<string> | null;
  /** Peers with a live P2P media connection. */
  p2pMediaPeers(): string[];
  closeP2pMedia(peerId: string): void;
  /** Closes P2P media connections and connects to everyone again (lower id offers). */
  rebuildP2p(): void;
  deliverChat(message: RoomChatMessage): void;
  deliverCaption(entry: RoomCaptionEntry): void;
  /** Leaves the room (E2EE unsupported, or the SFU cannot be used while the room is on it). */
  leave(): void;
}

/** The SFU pair; injectable so tests can run without WebRTC or workers. */
export type SfuPieces = {
  e2ee: Pick<E2eeSession, "start" | "onSignal" | "onPeerLeft" | "stop">;
  transport: Pick<
    SfuTransport,
    "start" | "stop" | "onRemoteTracks" | "onRemoteTracksRemoved" | "setLayers" | "replaceLocal"
  >;
};

export type SfuDeps = {
  supportsE2ee: () => boolean;
  createPieces: (o: {
    roomCode: string;
    localId: string;
    peerKey: string;
    iceServers: RTCIceServer[];
    keys: KeySink;
    onRemoteStream: (peerId: string, stream: MediaStream) => void;
    onRemoteGone: (peerId: string) => void;
  }) => SfuPieces;
  createKeySink: () => KeySink;
};

const browserDeps: SfuDeps = {
  supportsE2ee,
  createKeySink: createWorkerKeySink,
  createPieces: (o) => {
    const e2ee = new E2eeSession({ roomCode: o.roomCode, selfId: o.localId, sink: o.keys });
    const transport = new SfuTransport({
      roomCode: o.roomCode,
      peerId: o.localId,
      peerKey: o.peerKey,
      iceServers: o.iceServers,
      e2ee,
      onRemoteStream: o.onRemoteStream,
      onRemoteGone: o.onRemoteGone,
    });
    return { e2ee, transport };
  },
};

/** Forwards keys to the worker sink and keeps the room key on the main thread for chat. */
export class KeyTap implements KeySink {
  readonly recv = new Map<number, CryptoKey>();
  send: { keyId: number; key: CryptoKey } | null = null;

  constructor(
    private readonly inner: KeySink,
    private readonly onKey: (side: "send" | "recv") => void
  ) {}

  setReceiveKey(keyId: number, key: CryptoKey): void {
    this.recv.delete(keyId);
    this.recv.set(keyId, key);
    while (this.recv.size > 3) {
      const oldest = this.recv.keys().next().value;
      if (oldest === undefined) break;
      this.recv.delete(oldest);
    }
    this.inner.setReceiveKey(keyId, key);
    this.onKey("recv");
  }

  setSendKey(keyId: number, key: CryptoKey): void {
    this.send = { keyId, key };
    this.inner.setSendKey(keyId, key);
    this.onKey("send");
  }

  attachSender(sender: RTCRtpSender, kind: MediaKind): void {
    this.inner.attachSender(sender, kind);
  }

  attachReceiver(receiver: RTCRtpReceiver, kind: MediaKind): void {
    this.inner.attachReceiver(receiver, kind);
  }

  close(): void {
    this.inner.close();
  }
}

function str(v: unknown, max = 64): string | null {
  return typeof v === "string" && v.length > 0 && v.length <= max ? v : null;
}

type Sealable = { kind: "chat" | "caption"; message: RoomChatMessage };

const captionAsMessage = (e: RoomCaptionEntry): RoomChatMessage => ({
  id: e.id,
  senderId: "caption",
  senderName: e.speakerName,
  text: e.text,
  timestamp: e.timestamp,
});

const messageAsCaption = (m: RoomChatMessage): RoomCaptionEntry => ({
  id: m.id,
  speakerName: m.senderName,
  text: m.text,
  timestamp: m.timestamp,
});

export class SfuCoordinator {
  private readonly host: SfuHost;
  private readonly deps: SfuDeps;
  /** The ROOM's mode as the hub last said (JOIN_ACK / TRANSPORT_MODE). */
  private roomMode: TransportMode = "p2p";
  /** Bumped on every switch so a slow start cannot act after a newer decision. */
  private generation = 0;
  private e2ee: SfuPieces["e2ee"] | null = null;
  private transport: SfuPieces["transport"] | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private keys: KeyTap | null = null;
  /** Receive keys of the last SFU stint: a sealed message can still arrive after the return to P2P. */
  private retiredRecv = new Map<number, CryptoKey>();
  private dataSaver = false;
  private pinnedPeerId: string | null = null;
  private capped = false;
  private lastState = "p2p:false";

  /** P2P → SFU: peers whose P2P connection waits for their SFU media. */
  private readonly breakPending = new Set<string>();
  private breakTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly sfuStreams = new Map<string, MediaStream>();
  private readonly publishers = new Set<string>();

  /** SFU → P2P: peers whose P2P media has not arrived yet. */
  private returnWaiting: Set<string> | null = null;
  private returnTimer: ReturnType<typeof setTimeout> | null = null;

  /** Chat and captions share the sealing path; a caption travels as a message (speaker in senderName). */
  private outbox: Sealable[] = [];
  private inbox: { item: Sealable; at: number }[] = [];
  private chatChain: Promise<void> = Promise.resolve();

  constructor(host: SfuHost, deps: SfuDeps = browserDeps) {
    this.host = host;
    this.deps = deps;
  }

  /** The room's mode: drives P2P creation, chat sealing and file transfer in the engine. */
  get mode(): TransportMode {
    return this.roomMode;
  }

  /** Tells the UI about mode / key changes (deduplicated). */
  private emitState(): void {
    const e2ee = this.roomMode === "sfu" && Boolean(this.keys && (this.keys.send || this.keys.recv.size > 0));
    const key = `${this.roomMode}:${e2ee}`;
    if (key === this.lastState) return;
    this.lastState = key;
    this.host.state?.(this.roomMode, e2ee);
  }

  /** Video cap after a quota return (maxBitrate 150 kbps, scale 4). */
  get quotaCapped(): boolean {
    return this.capped;
  }

  hasSfuStream(peerId: string): boolean {
    return this.roomMode === "sfu" && this.sfuStreams.has(peerId);
  }

  // ------------------------------------------------------------ hub messages

  /** Handles TRANSPORT_MODE, SFU_*, ROOM_ENDED and E2EE_* from the hub. Returns true when consumed. */
  handleHubMessage(msg: Record<string, unknown>): boolean {
    switch (msg.type) {
      case "TRANSPORT_MODE": {
        if (msg.mode !== "p2p" && msg.mode !== "sfu") return true;
        this.onTransportMode({ mode: msg.mode, reason: msg.reason === "quota" ? "quota" : undefined });
        return true;
      }
      case "SFU_TRACKS": {
        const peerId = str(msg.peerId);
        const sessionId = str(msg.sessionId, 256);
        if (!peerId || !sessionId || !Array.isArray(msg.tracks)) return true;
        const tracks = msg.tracks
          .slice(0, 16)
          .map((t: unknown) => (t && typeof t === "object" ? str((t as { trackName?: unknown }).trackName, 32) : null))
          .filter((n): n is string => n !== null)
          .map((trackName) => ({ trackName }));
        if (tracks.length > 0) this.publishers.add(peerId);
        else this.publishers.delete(peerId);
        if (this.transport && this.roomMode === "sfu") {
          void this.transport.onRemoteTracks({ peerId, sessionId, tracks }).catch(() => {});
          this.refreshLayers();
        }
        return true;
      }
      case "SFU_TRACKS_REMOVED": {
        const peerId = str(msg.peerId);
        if (!peerId) return true;
        this.publishers.delete(peerId);
        this.sfuStreams.delete(peerId);
        if (this.transport) void this.transport.onRemoteTracksRemoved({ peerId }).catch(() => {});
        return true;
      }
      case "ROOM_ENDED": {
        if (msg.reason === "quota") this.onRoomEnded();
        return true;
      }
      case "E2EE_PUBKEY": {
        const fromId = str(msg.fromId);
        const publicKey = str(msg.publicKey, 1024);
        if (fromId && publicKey) this.e2eeSignal({ type: "E2EE_PUBKEY", fromId, publicKey });
        return true;
      }
      case "E2EE_KEY_HOLDER": {
        const peerId = str(msg.peerId);
        if (peerId) this.e2eeSignal({ type: "E2EE_KEY_HOLDER", peerId });
        return true;
      }
      case "E2EE_KEY_DELIVERY": {
        const fromId = str(msg.fromId);
        const toId = str(msg.toId);
        const wrappedKey = str(msg.wrappedKey, 1024);
        const iv = str(msg.iv, 64);
        const keyId = msg.keyId;
        if (fromId && toId && wrappedKey && iv && typeof keyId === "number") {
          this.e2eeSignal({ type: "E2EE_KEY_DELIVERY", fromId, toId, wrappedKey, iv, keyId });
        }
        return true;
      }
      default:
        return false;
    }
  }

  /**
   * JOIN_ACK carries the room's mode. A JOIN_ACK while in SFU mode is a rejoin
   * after the socket dropped: the hub closed our SFU session, so start over.
   * Returns false when the engine must not join (E2EE unsupported).
   */
  onJoinAck(roomMode: TransportMode): boolean {
    if (this.roomMode === "sfu") {
      this.generation++;
      this.clearBreak();
      this.clearRetry();
      this.stopSfuPieces();
      this.roomMode = "p2p";
      this.emitState();
    }
    if (roomMode === "sfu") return this.onTransportMode({ mode: "sfu" });
    return true;
  }

  private onTransportMode(msg: { mode: TransportMode; reason?: "quota" }): boolean {
    const action = resolveTransportSwitch(this.roomMode, msg);
    if (action === "start-sfu") return this.startSfu();
    if (action === "return-p2p") this.returnToP2p(msg.reason === "quota");
    else if (action === "noop" && msg.mode === "p2p" && msg.reason === "quota") {
      // A P2P room that would have gone to the SFU but the quota is exhausted (hub sends it once).
      this.dataSaver = true;
      this.host.notice("quota-p2p");
    }
    return true;
  }

  private e2eeSignal(sig: E2eeSignal): void {
    if (this.e2ee && this.roomMode === "sfu") void this.e2ee.onSignal(sig).catch(() => {});
  }

  // ------------------------------------------------------------ P2P → SFU

  private startSfu(): boolean {
    if (!this.deps.supportsE2ee()) {
      this.host.notice("e2ee-unsupported");
      this.host.leave();
      return false;
    }
    this.clearReturn();
    this.stopSfuPieces(); // a return to P2P may still hold the old pair
    this.roomMode = "sfu";
    this.capped = false;
    this.emitState();
    this.attemptStart(++this.generation, 1);
    return true;
  }

  private attemptStart(gen: number, attempt: number): void {
    let pieces: SfuPieces;
    try {
      const keys = new KeyTap(this.deps.createKeySink(), (side) => this.onKey(side));
      pieces = this.deps.createPieces({
        roomCode: this.host.roomCode,
        localId: this.host.localId,
        peerKey: this.host.peerKey(),
        iceServers: this.host.iceServers(),
        keys,
        onRemoteStream: (peerId, stream) => this.onSfuStream(peerId, stream),
        onRemoteGone: (peerId) => this.sfuStreams.delete(peerId),
      });
      this.keys = keys;
      this.e2ee = pieces.e2ee;
      this.transport = pieces.transport;
    } catch {
      this.onStartFailed(gen, attempt);
      return;
    }

    // Both start synchronously so hub messages that follow (key holder, tracks) queue behind them.
    Promise.all([
      pieces.e2ee.start((sig) => this.host.sendToHub(sig)),
      pieces.transport.start(this.host.outboundStream()),
    ])
      .then(() => {
        if (gen !== this.generation) return;
        for (const peerId of this.host.p2pMediaPeers()) this.breakPending.add(peerId);
        this.breakTimer = setTimeout(() => this.forceBreak(), MAKE_BEFORE_BREAK_MS);
        this.refreshLayers();
      })
      .catch(() => this.onStartFailed(gen, attempt));
  }

  /**
   * Room on the SFU: retry once after 3 s, then leave the call (fatal notice).
   * Room back on P2P: make sure everyone has P2P media.
   */
  private onStartFailed(gen: number, attempt: number): void {
    if (this.roomMode === "p2p") {
      if (gen === this.generation) this.stopSfuPieces();
      this.rebuildIfMissingMedia();
      return;
    }
    if (gen !== this.generation) return;
    this.stopSfuPieces();
    if (attempt === 1) {
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (gen === this.generation && this.roomMode === "sfu") this.attemptStart(gen, 2);
      }, SFU_RETRY_MS);
      return;
    }
    this.generation++;
    this.outbox = [];
    this.host.notice("sfu-unavailable", true);
    this.host.leave();
  }

  private rebuildIfMissingMedia(): void {
    const live = new Set(this.host.p2pMediaPeers());
    if (this.host.remotePeers().some((p) => !live.has(p.id))) this.host.rebuildP2p();
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private onSfuStream(peerId: string, stream: MediaStream): void {
    if (this.roomMode !== "sfu") return; // returning to P2P: P2P media wins
    this.sfuStreams.set(peerId, stream);
    this.host.remoteStream(peerId, stream);
    if (this.breakPending.has(peerId) && stream.getVideoTracks().length > 0) {
      this.breakPending.delete(peerId);
      this.host.closeP2pMedia(peerId);
    }
  }

  /** After 8 s, close every remaining P2P link (a peer that cannot use the SFU leaves the call). */
  private forceBreak(): void {
    this.breakTimer = null;
    for (const peerId of [...this.breakPending]) this.host.closeP2pMedia(peerId);
    this.breakPending.clear();
  }

  private clearBreak(): void {
    if (this.breakTimer) clearTimeout(this.breakTimer);
    this.breakTimer = null;
    this.breakPending.clear();
  }

  // ------------------------------------------------------------ SFU → P2P

  private returnToP2p(quota: boolean): void {
    this.generation++;
    this.clearBreak();
    this.clearRetry();
    this.roomMode = "p2p";
    this.emitState();
    if (quota) {
      this.capped = true;
      this.dataSaver = true;
    }
    this.host.rebuildP2p();
    this.flushOutboxInClear();
    if (quota) this.host.notice("quota-p2p");

    const waiting = new Set(this.host.remotePeers().map((p) => p.id));
    if (waiting.size === 0) {
      this.stopSfuPieces();
      return;
    }
    this.returnWaiting = waiting;
    this.returnTimer = setTimeout(() => {
      this.clearReturn();
      if (this.roomMode === "p2p") this.stopSfuPieces();
    }, MAKE_BEFORE_BREAK_MS);
  }

  /** P2P media from a peer arrived (engine ontrack). */
  onP2pMedia(peerId: string): void {
    if (!this.returnWaiting) return;
    this.returnWaiting.delete(peerId);
    if (this.returnWaiting.size === 0) {
      this.clearReturn();
      if (this.roomMode === "p2p") this.stopSfuPieces();
    }
  }

  private clearReturn(): void {
    if (this.returnTimer) clearTimeout(this.returnTimer);
    this.returnTimer = null;
    this.returnWaiting = null;
  }

  private onRoomEnded(): void {
    this.generation++;
    this.clearBreak();
    this.clearRetry();
    this.clearReturn();
    this.stopSfuPieces();
    this.roomMode = "p2p";
    this.emitState();
    this.host.notice("quota-ended");
  }

  private stopSfuPieces(): void {
    const transport = this.transport;
    const e2ee = this.e2ee;
    this.transport = null;
    this.e2ee = null;
    if (this.keys && this.keys.recv.size > 0) this.retiredRecv = new Map(this.keys.recv);
    this.keys = null;
    this.sfuStreams.clear();
    this.publishers.clear();
    this.emitState();
    if (transport) void transport.stop().catch(() => {});
    if (e2ee) e2ee.stop();
  }

  // ------------------------------------------------------------ engine events

  onPeerLeft(peerId: string): void {
    this.breakPending.delete(peerId);
    this.returnWaiting?.delete(peerId);
    if (this.e2ee) void this.e2ee.onPeerLeft(peerId).catch(() => {});
  }

  onLocalStreamChanged(): void {
    if (this.transport && this.roomMode === "sfu") {
      void this.transport.replaceLocal(this.host.outboundStream()).catch(() => {});
    }
  }

  setLayerHints(hints: { pinnedPeerId?: string | null; dataSaver?: boolean }): void {
    if (hints.pinnedPeerId !== undefined) this.pinnedPeerId = hints.pinnedPeerId;
    if (hints.dataSaver !== undefined) this.dataSaver = hints.dataSaver;
    this.refreshLayers();
  }

  /** Recomputes every remote camera layer (off-page tiles get `null`). */
  refreshLayers(): void {
    if (!this.transport || this.roomMode !== "sfu") return;
    const peers = this.host.remotePeers();
    const visible = this.host.visiblePeerIds();
    const visibleTiles = visible ? visible.size : peers.length + 1;
    const byPeer: Record<string, Rid | null> = {};
    for (const p of peers) {
      byPeer[p.id] =
        visible && !visible.has(p.id)
          ? null
          : pickRid({
              isPinnedOrSpotlight: this.pinnedPeerId === p.id,
              isFullscreen: false,
              visibleTiles,
              dataSaver: this.dataSaver,
              isScreen: p.isScreenSharing,
            });
    }
    void this.transport.setLayers(byPeer).catch(() => {});
  }

  // ------------------------------------------------------------ sealed chat

  /** SFU mode: chat goes through the hub encrypted with the room key; queued until a key exists. */
  sendChat(message: RoomChatMessage): void {
    this.sendSealable({ kind: "chat", message });
  }

  /** Captions (transcribed speech) are sealed exactly like chat. */
  sendCaption(entry: RoomCaptionEntry): void {
    this.sendSealable({ kind: "caption", message: captionAsMessage(entry) });
  }

  private sendSealable(item: Sealable): void {
    if (!this.keys?.send) {
      if (this.outbox.length < MAX_PENDING_CHATS) this.outbox.push(item);
      return;
    }
    this.sealAndSend(item);
  }

  private sealAndSend(item: Sealable): void {
    const send = this.keys?.send;
    if (!send) return;
    const { kind, message } = item;
    this.chatChain = this.chatChain
      .then(async () => {
        const text = await sealChatText(
          message.id,
          message.text,
          send.key,
          send.keyId,
          kind === "caption" ? MAX_SEALED_CAPTION_CHARS : MAX_SEALED_CHAT_CHARS
        );
        const sealed = { ...message, text };
        this.host.sendToHub(
          kind === "caption"
            ? { type: "CAPTION", entry: messageAsCaption(sealed) }
            : { type: "CHAT_MESSAGE", message: sealed }
        );
      })
      .catch(() => {});
  }

  private flushOutboxInClear(): void {
    const queued = this.outbox;
    this.outbox = [];
    for (const { kind, message } of queued) {
      this.host.sendToHub(
        kind === "caption"
          ? { type: "CAPTION", entry: messageAsCaption(message) }
          : { type: "CHAT_MESSAGE", message }
      );
    }
  }

  isSealedCaption(entry: RoomCaptionEntry): boolean {
    return this.isSealedChat(captionAsMessage(entry));
  }

  receiveSealedCaption(entry: RoomCaptionEntry): void {
    this.receiveSealed({ kind: "caption", message: captionAsMessage(entry) });
  }

  /** Any text with the sealed prefix: opened with a held key or dropped, never shown as ciphertext. */
  isSealedChat(message: RoomChatMessage): boolean {
    return message.text.startsWith(SEALED_CHAT_PREFIX);
  }

  /** Decrypts a sealed chat; held (never shown sealed) until a key for its keyId exists. */
  receiveSealedChat(message: RoomChatMessage): void {
    this.receiveSealed({ kind: "chat", message });
  }

  private receiveSealed(item: Sealable): void {
    const now = Date.now();
    this.inbox = this.inbox.filter(
      (p) => now - p.at < PENDING_CHAT_TTL_MS && !(p.item.kind === item.kind && p.item.message.id === item.message.id)
    );
    void this.tryOpen(item, now);
  }

  private async tryOpen(item: Sealable, at: number): Promise<void> {
    const { kind, message } = item;
    // Back on P2P: only the keys still held can open it; otherwise it is dropped.
    const recv = this.keys ? this.keys.recv : this.retiredRecv;
    const res =
      recv.size > 0
        ? await openChatText(message.id, message.text, recv)
        : ({ ok: false, reason: "missing-key" } as const);
    if (res.ok) {
      const opened = { ...message, text: res.text };
      if (kind === "caption") this.host.deliverCaption(messageAsCaption(opened));
      else this.host.deliverChat(opened);
    } else if (res.reason === "missing-key" && this.roomMode === "sfu" && this.inbox.length < MAX_PENDING_CHATS) {
      this.inbox.push({ item, at });
    }
  }

  private onKey(side: "send" | "recv"): void {
    this.emitState();
    if (side === "send") {
      const queued = this.outbox;
      this.outbox = [];
      for (const item of queued) this.sealAndSend(item);
      return;
    }
    const pending = this.inbox;
    this.inbox = [];
    for (const p of pending) void this.tryOpen(p.item, p.at);
  }

  /** A data-only (file) connection closed: true when that peer needs its P2P media back. */
  needsMediaAfterDataOnly(): boolean {
    return this.roomMode === "p2p";
  }

  dispose(): void {
    this.generation++;
    this.clearBreak();
    this.clearRetry();
    this.clearReturn();
    this.stopSfuPieces();
    this.outbox = [];
    this.inbox = [];
    this.retiredRecv = new Map();
    this.roomMode = "p2p";
    this.emitState();
  }
}
