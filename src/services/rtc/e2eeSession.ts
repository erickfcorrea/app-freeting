/**
 * Room-key lifecycle for SFU mode. One peer (the hub's E2EE_KEY_HOLDER) generates
 * the room key and wraps it for every other peer's ECDH public key. The holder
 * rotates the key (keyId + 1) whenever someone leaves; a new holder always rotates,
 * since non-holders only hold non-extractable keys.
 *
 * Rotation timing: receivers install a new key at once (the worker keeps three);
 * the local sender switches to it only after `sendSwitchDelayMs` (1500 ms).
 */
import type { MediaKind } from "./e2ee/frameCrypto";
import { generateIdentity, generateRoomKey, unwrapRoomKey, wrapRoomKey } from "./e2ee/keyExchange";

export type E2eeSignal =
  | { type: "E2EE_PUBKEY"; fromId: string; publicKey: string }
  | { type: "E2EE_KEY_HOLDER"; peerId: string }
  | { type: "E2EE_KEY_DELIVERY"; fromId: string; toId: string; wrappedKey: string; iv: string; keyId: number };

export type E2eeOutgoing =
  | { type: "E2EE_PUBKEY"; publicKey: string }
  | { type: "E2EE_KEY_DELIVERY"; toId: string; wrappedKey: string; iv: string; keyId: number };

/** Where keys go and how transforms are attached. Browser: `createWorkerKeySink()`; tests: a fake. */
export interface KeySink {
  setReceiveKey(keyId: number, key: CryptoKey): void;
  setSendKey(keyId: number, key: CryptoKey): void;
  attachSender(sender: RTCRtpSender, kind: MediaKind): void;
  attachReceiver(receiver: RTCRtpReceiver, kind: MediaKind): void;
  close(): void;
}

/** frameCrypto puts keyId in one header byte, so ids wrap at 255. */
const MAX_KEY_ID = 255;

export class E2eeSession {
  private readonly roomCode: string;
  private readonly selfId: string;
  private readonly sink: KeySink;
  private readonly sendSwitchDelayMs: number;
  private readonly rotateDebounceMs: number;
  private rotateTimer: ReturnType<typeof setTimeout> | null = null;
  /** Newest key waiting for the pending send switch (the deadline is not reset by newer keys). */
  private nextSend: { keyId: number; key: CryptoKey } | null = null;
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

  attachSender(sender: RTCRtpSender, kind: MediaKind): void {
    this.sink.attachSender(sender, kind);
  }

  attachReceiver(receiver: RTCRtpReceiver, kind: MediaKind): void {
    this.sink.attachReceiver(receiver, kind);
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
    this.sink.close();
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
    this.install(keyId, key);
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
    let key: CryptoKey;
    try {
      key = await unwrapRoomKey(sig, this.identity.keyPair.privateKey, holderKey, {
        roomCode: this.roomCode,
        keyId: sig.keyId,
      });
    } catch {
      return; // forged, replayed or wrapped for someone else
    }
    this.install(sig.keyId, key);
  }

  private install(keyId: number, key: CryptoKey): void {
    this.latestKeyId = keyId;
    this.sink.setReceiveKey(keyId, key);
    if (!this.hasSendKey) {
      // First key: nobody can decrypt us yet anyway, so start sending at once.
      this.hasSendKey = true;
      this.sink.setSendKey(keyId, key);
      return;
    }
    this.nextSend = { keyId, key };
    if (this.sendTimer) return; // keep the original deadline; it will switch to the newest key
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null;
      const next = this.nextSend;
      this.nextSend = null;
      if (next && !this.stopped) this.sink.setSendKey(next.keyId, next.key);
    }, this.sendSwitchDelayMs);
  }
}

type ScriptTransformCtor = new (worker: Worker, options: unknown) => unknown;
type LegacySender = RTCRtpSender & { createEncodedStreams(): { readable: ReadableStream; writable: WritableStream } };
type LegacyReceiver = RTCRtpReceiver & { createEncodedStreams(): { readable: ReadableStream; writable: WritableStream } };

/** True when the browser lacks RTCRtpScriptTransform and the PC needs `encodedInsertableStreams: true`. */
export function needsLegacyEncodedStreams(): boolean {
  return typeof window !== "undefined" && !("RTCRtpScriptTransform" in window);
}

/**
 * Browser sink: one worker for send transforms and one for receive transforms,
 * so a new key can be live for receiving while sending still uses the old one.
 */
export function createWorkerKeySink(): KeySink {
  const spawn = () => new Worker(new URL("./e2ee/e2ee.worker.ts", import.meta.url), { type: "module" });
  const sendWorker = spawn();
  const recvWorker = spawn();
  const ScriptTransform = (window as unknown as { RTCRtpScriptTransform?: ScriptTransformCtor }).RTCRtpScriptTransform;

  const attach = (worker: Worker, target: RTCRtpSender | RTCRtpReceiver, side: "send" | "receive", kind: MediaKind) => {
    if (ScriptTransform) {
      (target as unknown as { transform: unknown }).transform = new ScriptTransform(worker, { side, kind });
      return;
    }
    const { readable, writable } = (target as LegacySender | LegacyReceiver).createEncodedStreams();
    worker.postMessage({ op: "stream", side, kind, readable, writable }, [readable, writable] as unknown as Transferable[]);
  };

  return {
    setReceiveKey: (keyId, key) => recvWorker.postMessage({ op: "setKey", keyId, raw: key }),
    setSendKey: (keyId, key) => sendWorker.postMessage({ op: "setKey", keyId, raw: key }),
    attachSender: (sender, kind) => attach(sendWorker, sender, "send", kind),
    attachReceiver: (receiver, kind) => attach(recvWorker, receiver, "receive", kind),
    close: () => {
      sendWorker.terminate();
      recvWorker.terminate();
    },
  };
}
