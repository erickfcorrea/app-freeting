/**
 * Room-key lifecycle for SFU mode. One peer (the hub's E2EE_KEY_HOLDER) generates
 * the room key and wraps it for every other peer's ECDH public key. The holder
 * rotates the key (keyId + 1) whenever someone leaves; a new holder always rotates,
 * since non-holders only hold non-extractable keys.
 *
 * Rotation timing: receivers install a new key at once (LiveKit's key ring keeps
 * 16 indexes); the local sender switches to it only after `sendSwitchDelayMs` (1500 ms).
 *
 * Every installed key reaches the sink twice: as a non-extractable CryptoKey (sealed
 * chat/captions) and as its raw bytes (LiveKit derives its frame keys from them).
 * The raw bytes never leave this session and its sink.
 */
import { generateIdentity, generateRoomKey, importRoomKey, unwrapRoomKeyRaw, wrapRoomKey } from "./e2ee/keyExchange";

export type E2eeSignal =
  | { type: "E2EE_PUBKEY"; fromId: string; publicKey: string }
  | { type: "E2EE_KEY_HOLDER"; peerId: string }
  | { type: "E2EE_KEY_DELIVERY"; fromId: string; toId: string; wrappedKey: string; iv: string; keyId: number };

export type E2eeOutgoing =
  | { type: "E2EE_PUBKEY"; publicKey: string }
  | { type: "E2EE_KEY_DELIVERY"; toId: string; wrappedKey: string; iv: string; keyId: number };

/** Where installed keys go (the coordinator's KeyTap, which feeds the LiveKit transport). */
export interface KeySink {
  /** Accept frames under this key (the sender keeps its current key). */
  setReceiveKey(keyId: number, key: CryptoKey, raw: ArrayBuffer): void;
  /** Start encrypting with this key. */
  setSendKey(keyId: number, key: CryptoKey, raw: ArrayBuffer): void;
}

type InstalledKey = { keyId: number; key: CryptoKey; raw: ArrayBuffer };

/** Sealed chat puts keyId in one byte, so ids wrap at 255. */
const MAX_KEY_ID = 255;

export class E2eeSession {
  private readonly roomCode: string;
  private readonly selfId: string;
  private readonly sink: KeySink;
  private readonly sendSwitchDelayMs: number;
  private readonly rotateDebounceMs: number;
  private rotateTimer: ReturnType<typeof setTimeout> | null = null;
  /** Newest key waiting for the pending send switch (the deadline is not reset by newer keys). */
  private nextSend: InstalledKey | null = null;
  private send: ((sig: E2eeOutgoing) => void) | null = null;
  private identity: Awaited<ReturnType<typeof generateIdentity>> | null = null;
  private readonly pubkeys = new Map<string, string>();
  private holderId: string | null = null;
  /** Only while we are the holder: the raw key we wrap for others. */
  private own: { keyId: number; raw: ArrayBuffer } | null = null;
  private readonly delivered = new Set<string>();
  private latestKeyId: number | null = null;
  private hasSendKey = false;
  private sendTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingDelivery: Extract<E2eeSignal, { type: "E2EE_KEY_DELIVERY" }> | null = null;
  private ops: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(o: { roomCode: string; selfId: string; sink: KeySink; sendSwitchDelayMs?: number; rotateDebounceMs?: number }) {
    this.roomCode = o.roomCode;
    this.selfId = o.selfId;
    this.sink = o.sink;
    this.sendSwitchDelayMs = o.sendSwitchDelayMs ?? 1500;
    this.rotateDebounceMs = o.rotateDebounceMs ?? 1000;
  }

  get keyHolderId(): string | null {
    return this.holderId;
  }

  /** Creates this peer's identity and publishes E2EE_PUBKEY. Rejects if setup fails (caller falls back to P2P). */
  async start(send: (sig: E2eeOutgoing) => void): Promise<void> {
    this.send = send;
    await this.enqueue(async () => {
      this.identity = await generateIdentity();
      send({ type: "E2EE_PUBKEY", publicKey: this.identity.publicKeyB64 });
    }, true);
  }

  onSignal(sig: E2eeSignal): Promise<void> {
    return this.enqueue(async () => {
      if (sig.type === "E2EE_PUBKEY") {
        if (sig.fromId === this.selfId) return;
        this.pubkeys.set(sig.fromId, sig.publicKey);
        this.delivered.delete(sig.fromId); // a new identity needs the key again
        if (this.pendingDelivery?.fromId === sig.fromId) {
          const d = this.pendingDelivery;
          this.pendingDelivery = null;
          // The holder may have changed while the delivery waited for this pubkey.
          if (d.fromId === this.holderId) await this.acceptDelivery(d);
        }
        await this.deliverMissing();
      } else if (sig.type === "E2EE_KEY_HOLDER") {
        this.holderId = sig.peerId;
        if (sig.peerId === this.selfId) await this.takeHolder(null);
        else this.own = null;
      } else if (sig.type === "E2EE_KEY_DELIVERY") {
        if (sig.toId !== this.selfId || sig.fromId !== this.holderId || sig.fromId === this.selfId) return;
        await this.acceptDelivery(sig);
      }
    });
  }

  /** Called when the hub names us holder; `peers` = currently admitted peers (excluding self). */
  becomeHolder(peers: string[]): Promise<void> {
    return this.enqueue(async () => {
      this.holderId = this.selfId;
      await this.takeHolder(peers);
    });
  }

  onPeerLeft(peerId: string): Promise<void> {
    return this.enqueue(async () => {
      const known = this.pubkeys.delete(peerId);
      this.delivered.delete(peerId);
      if (this.holderId === this.selfId && this.own && known) this.scheduleRotate();
    });
  }

  /** Coalesces leaves within `rotateDebounceMs` into one rotation. */
  private scheduleRotate(): void {
    if (this.rotateTimer) return;
    this.rotateTimer = setTimeout(() => {
      this.rotateTimer = null;
      void this.enqueue(async () => {
        if (this.holderId === this.selfId && this.own) await this.rotate();
      });
    }, this.rotateDebounceMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.sendTimer) clearTimeout(this.sendTimer);
    if (this.rotateTimer) clearTimeout(this.rotateTimer);
    this.sendTimer = null;
    this.rotateTimer = null;
    this.own = null;
    this.nextSend = null;
  }

  private enqueue(fn: () => Promise<void>, rethrow = false): Promise<void> {
    const next = this.ops.then(() => (this.stopped ? undefined : fn()));
    this.ops = next.catch(() => {});
    return rethrow ? next : this.ops;
  }

  private async takeHolder(peers: string[] | null): Promise<void> {
    if (peers) for (const id of [...this.pubkeys.keys()]) if (!peers.includes(id)) this.pubkeys.delete(id);
    if (this.own) {
      await this.deliverMissing();
      return;
    }
    await this.rotate();
  }

  private async rotate(): Promise<void> {
    if (this.rotateTimer) clearTimeout(this.rotateTimer); // this rotation covers pending leaves
    this.rotateTimer = null;
    const keyId = this.latestKeyId === null || this.latestKeyId >= MAX_KEY_ID ? 0 : this.latestKeyId + 1;
    const { key, raw } = await generateRoomKey();
    this.own = { keyId, raw };
    this.delivered.clear();
    this.install({ keyId, key, raw });
    await this.deliverMissing();
  }

  private async deliverMissing(): Promise<void> {
    const own = this.own;
    if (!own || !this.identity || !this.send || this.holderId !== this.selfId) return;
    for (const [peerId, publicKey] of this.pubkeys) {
      if (this.delivered.has(peerId)) continue;
      const wrapped = await wrapRoomKey(own.raw, this.identity.keyPair.privateKey, publicKey, {
        roomCode: this.roomCode,
        keyId: own.keyId,
      });
      if (this.own !== own) return; // rotated meanwhile
      this.delivered.add(peerId);
      this.send({ type: "E2EE_KEY_DELIVERY", toId: peerId, keyId: own.keyId, ...wrapped });
    }
  }

  private async acceptDelivery(sig: Extract<E2eeSignal, { type: "E2EE_KEY_DELIVERY" }>): Promise<void> {
    if (!Number.isInteger(sig.keyId) || sig.keyId < 0 || sig.keyId > MAX_KEY_ID) return;
    if (sig.keyId === this.latestKeyId) return;
    const holderKey = this.pubkeys.get(sig.fromId);
    if (!holderKey || !this.identity) {
      this.pendingDelivery = sig;
      return;
    }
    let raw: ArrayBuffer;
    let key: CryptoKey;
    try {
      raw = await unwrapRoomKeyRaw(sig, this.identity.keyPair.privateKey, holderKey, {
        roomCode: this.roomCode,
        keyId: sig.keyId,
      });
      key = await importRoomKey(raw);
    } catch {
      return; // forged, replayed or wrapped for someone else
    }
    if (this.stopped) return;
    this.install({ keyId: sig.keyId, key, raw });
  }

  private install(k: InstalledKey): void {
    this.latestKeyId = k.keyId;
    this.sink.setReceiveKey(k.keyId, k.key, k.raw);
    if (!this.hasSendKey) {
      // First key: nobody can decrypt us yet anyway, so start sending at once.
      this.hasSendKey = true;
      this.sink.setSendKey(k.keyId, k.key, k.raw);
      return;
    }
    this.nextSend = k;
    if (this.sendTimer) return; // keep the original deadline; it will switch to the newest key
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null;
      const next = this.nextSend;
      this.nextSend = null;
      if (next && !this.stopped) this.sink.setSendKey(next.keyId, next.key, next.raw);
    }, this.sendSwitchDelayMs);
  }
}
