import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { decryptFrame, encryptFrame } from "../src/services/rtc/e2ee/frameCrypto";
import { E2eeSession, type E2eeOutgoing, type E2eeSignal, type KeySink } from "../src/services/rtc/e2eeSession";

class FakeSink implements KeySink {
  recv = new Map<number, CryptoKey>();
  sendKeyId: number | null = null;
  sendKey: CryptoKey | null = null;
  sendHistory: number[] = [];
  /** Raw bytes as the LiveKit transport gets them, by keyId. */
  raw = new Map<number, ArrayBuffer>();
  /** Mirrors the worker: keeps the 3 most recent keys. */
  setReceiveKey(keyId: number, key: CryptoKey, raw: ArrayBuffer): void {
    this.raw.set(keyId, raw);
    this.recv.delete(keyId);
    this.recv.set(keyId, key);
    while (this.recv.size > 3) this.recv.delete(this.recv.keys().next().value as number);
  }
  setSendKey(keyId: number, key: CryptoKey, raw: ArrayBuffer): void {
    this.raw.set(keyId, raw);
    this.sendKeyId = keyId; this.sendKey = key; this.sendHistory.push(keyId);
  }
}

/** Minimal in-memory hub: holder tracking, pubkey store/broadcast, holder-only delivery. */
class Relay {
  peers = new Map<string, { session: E2eeSession; sink: FakeSink }>();
  pubkeys = new Map<string, string>();
  holder: string | null = null;
  sessions: E2eeSession[] = [];

  private post(to: string, sig: E2eeSignal): void {
    setImmediate(() => { void this.peers.get(to)?.session.onSignal(sig); });
  }

  private route(from: string, sig: E2eeOutgoing): void {
    if (!this.peers.has(from)) return; // left peers can't talk
    if (sig.type === "E2EE_PUBKEY") {
      this.pubkeys.set(from, sig.publicKey);
      for (const id of this.peers.keys()) if (id !== from) this.post(id, { type: "E2EE_PUBKEY", fromId: from, publicKey: sig.publicKey });
    } else {
      if (from !== this.holder || !this.peers.has(sig.toId) || sig.toId === from) return;
      this.post(sig.toId, { ...sig, fromId: from });
    }
  }

  async join(id: string, delayMs = 20, debounceMs = 50): Promise<FakeSink> {
    const sink = new FakeSink();
    const session = new E2eeSession({ roomCode: "sala-1", selfId: id, sink, sendSwitchDelayMs: delayMs, rotateDebounceMs: debounceMs });
    this.sessions.push(session);
    this.peers.set(id, { session, sink });
    if (!this.holder) this.holder = id;
    this.post(id, { type: "E2EE_KEY_HOLDER", peerId: this.holder });
    for (const [pid, publicKey] of this.pubkeys) this.post(id, { type: "E2EE_PUBKEY", fromId: pid, publicKey });
    await session.start((sig) => this.route(id, sig));
    return sink;
  }

  leave(id: string): void {
    this.peers.delete(id);
    this.pubkeys.delete(id);
    for (const p of this.peers.values()) void p.session.onPeerLeft(id);
    if (this.holder === id) {
      this.holder = this.peers.keys().next().value ?? null;
      if (this.holder) for (const pid of this.peers.keys()) this.post(pid, { type: "E2EE_KEY_HOLDER", peerId: this.holder });
    }
  }
}

async function waitFor(cond: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > until) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Frames encrypted by `from`'s send key decrypt with `to`'s receive keys. */
async function canDecrypt(from: FakeSink, to: FakeSink): Promise<boolean> {
  const data = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).buffer;
  const enc = await encryptFrame(data, from.sendKey!, from.sendKeyId!, 1);
  return (await decryptFrame(enc, to.recv, 1)) !== null;
}

const maxKey = (s: FakeSink) => Math.max(-1, ...s.recv.keys());

let relay: Relay;
afterEach(() => { for (const s of relay.sessions) s.stop(); });

describe("E2eeSession", () => {
  it("detentor entrega a chave aos outros e todos decifram uns aos outros", async () => {
    relay = new Relay();
    const a = await relay.join("A");
    const b = await relay.join("B");
    const c = await relay.join("C");
    await waitFor(() => [a, b, c].every((s) => s.sendKeyId !== null && s.sendKeyId === a.sendKeyId));
    assert.ok(await canDecrypt(a, b));
    assert.ok(await canDecrypt(b, c));
    assert.ok(await canDecrypt(c, a));
  });

  it("quando alguém sai, os que ficam recebem keyId novo e quem saiu não", async () => {
    relay = new Relay();
    const a = await relay.join("A");
    const b = await relay.join("B");
    const c = await relay.join("C");
    await waitFor(() => [a, b, c].every((s) => s.sendKeyId !== null));
    const before = a.sendKeyId!;
    relay.leave("C");
    await waitFor(() => a.sendKeyId === before + 1 && b.sendKeyId === before + 1);
    assert.equal(maxKey(c), before);
    assert.ok(await canDecrypt(a, b));
    const data = new Uint8Array(12).buffer;
    const enc = await encryptFrame(data, a.sendKey!, a.sendKeyId!, 1);
    assert.equal(await decryptFrame(enc, c.recv, 1), null);
  });

  it("receptor instala a chave nova na hora; o envio só troca após o atraso", async () => {
    relay = new Relay();
    const a = await relay.join("A", 300);
    const b = await relay.join("B", 300);
    await waitFor(() => a.sendKeyId !== null && b.sendKeyId !== null);
    const k = a.sendKeyId!;
    const c = await relay.join("C", 300);
    await waitFor(() => c.recv.has(k));
    relay.leave("C");
    await waitFor(() => b.recv.has(k + 1), 1000);
    assert.equal(b.sendKeyId, k);
    await waitFor(() => b.sendKeyId === k + 1, 1000);
  });

  it("bytes crus da chave (para o LiveKit) são iguais em todos e mudam na rotação", async () => {
    relay = new Relay();
    const a = await relay.join("A");
    const b = await relay.join("B");
    const c = await relay.join("C");
    await waitFor(() => [a, b, c].every((s) => s.sendKeyId !== null && s.sendKeyId === a.sendKeyId));
    const k = a.sendKeyId!;
    const hex = (buf: ArrayBuffer | undefined) => Buffer.from(buf ?? new ArrayBuffer(0)).toString("hex");
    assert.equal(a.raw.get(k)!.byteLength, 32);
    assert.equal(hex(a.raw.get(k)), hex(b.raw.get(k)));
    assert.equal(hex(a.raw.get(k)), hex(c.raw.get(k)));
    relay.leave("C");
    await waitFor(() => b.sendKeyId === k + 1 && a.sendKeyId === k + 1);
    assert.equal(hex(a.raw.get(k + 1)), hex(b.raw.get(k + 1)));
    assert.notEqual(hex(a.raw.get(k + 1)), hex(a.raw.get(k)));
    assert.equal(c.raw.has(k + 1), false);
  });

  it("entrega vinda de quem não é detentor é ignorada", async () => {
    relay = new Relay();
    const a = await relay.join("A");
    const b = await relay.join("B");
    await waitFor(() => b.sendKeyId !== null);
    const sizeBefore = b.recv.size;
    const session = relay.peers.get("B")!.session;
    await session.onSignal({ type: "E2EE_KEY_DELIVERY", fromId: "C", toId: "B", wrappedKey: "AAAA", iv: "AAAAAAAAAAAAAAAA", keyId: 99 });
    assert.equal(b.recv.size, sizeBefore);
    assert.ok(!b.recv.has(99));
    assert.ok(a.sendKeyId !== null);
  });

  it("detentor sai antes de entregar ao recém-chegado → o próximo entrega em até 3 s", async () => {
    relay = new Relay();
    await relay.join("A");
    const b = await relay.join("B");
    await waitFor(() => b.sendKeyId !== null);
    const d = await relay.join("D");
    relay.leave("A");
    await waitFor(() => d.sendKeyId !== null && b.sendKeyId === d.sendKeyId, 3000);
    assert.ok(await canDecrypt(b, d));
    assert.ok(await canDecrypt(d, b));
  });

  it("duas saídas em menos de 1000 ms geram uma só rotação", async () => {
    relay = new Relay();
    const a = await relay.join("A", 20, 1000);
    const b = await relay.join("B", 20, 1000);
    const c = await relay.join("C", 20, 1000);
    const d = await relay.join("D", 20, 1000);
    await waitFor(() => [a, b, c, d].every((s) => s.sendKeyId === 0));
    relay.leave("C");
    await new Promise((r) => setTimeout(r, 300));
    relay.leave("D");
    await waitFor(() => a.sendKeyId === 1 && b.sendKeyId === 1);
    await new Promise((r) => setTimeout(r, 1300));
    assert.equal(maxKey(b), 1);
    assert.deepEqual(a.sendHistory, [0, 1]);
  });

  it("rotações seguidas: com 3 chaves vivas quadros antigos decifram e o envio vai direto à mais nova no 1º prazo", async () => {
    relay = new Relay();
    const a = await relay.join("A", 1500, 50);
    const b = await relay.join("B", 1500, 50);
    await relay.join("C", 1500, 50);
    await relay.join("D", 1500, 50);
    await waitFor(() => a.sendKeyId === 0 && b.sendKeyId === 0);
    const t0 = Date.now();
    relay.leave("C");
    await waitFor(() => b.recv.has(1));
    relay.leave("D");
    await waitFor(() => b.recv.has(2));
    assert.equal(a.sendKeyId, 0);
    assert.ok(await canDecrypt(a, b), "sender still on key 0 decrypts at B");
    await waitFor(() => b.sendKeyId === 2, 2500);
    assert.ok(Date.now() - t0 < 2200, "switched at the first deadline");
    assert.deepEqual(b.sendHistory, [0, 2]);
    assert.ok(await canDecrypt(b, a));
  });

  it("entrega pendente (sem pubkey do detentor) é descartada se o detentor mudou antes da pubkey chegar", async () => {
    relay = new Relay(); // só para o afterEach
    const run = async (changeHolder: boolean) => {
      const outA: E2eeOutgoing[] = [];
      const outB: E2eeOutgoing[] = [];
      const sinkA = new FakeSink();
      const sinkB = new FakeSink();
      const A = new E2eeSession({ roomCode: "sala-1", selfId: "A", sink: sinkA, sendSwitchDelayMs: 10, rotateDebounceMs: 10 });
      const B = new E2eeSession({ roomCode: "sala-1", selfId: "B", sink: sinkB, sendSwitchDelayMs: 10, rotateDebounceMs: 10 });
      relay.sessions.push(A, B);
      await A.start((sig) => outA.push(sig));
      await B.start((sig) => outB.push(sig));
      const pubOf = (out: E2eeOutgoing[]) => out.find((x) => x.type === "E2EE_PUBKEY") as Extract<E2eeOutgoing, { type: "E2EE_PUBKEY" }>;
      await A.onSignal({ type: "E2EE_KEY_HOLDER", peerId: "A" });
      await A.onSignal({ type: "E2EE_PUBKEY", fromId: "B", publicKey: pubOf(outB).publicKey });
      await waitFor(() => outA.some((x) => x.type === "E2EE_KEY_DELIVERY"));
      const d = outA.find((x) => x.type === "E2EE_KEY_DELIVERY") as Extract<E2eeOutgoing, { type: "E2EE_KEY_DELIVERY" }>;
      await B.onSignal({ type: "E2EE_KEY_HOLDER", peerId: "A" });
      await B.onSignal({ ...d, fromId: "A" }); // pendente: B ainda não tem a pubkey de A
      if (changeHolder) await B.onSignal({ type: "E2EE_KEY_HOLDER", peerId: "C" });
      await B.onSignal({ type: "E2EE_PUBKEY", fromId: "A", publicKey: pubOf(outA).publicKey });
      await new Promise((r) => setTimeout(r, 50));
      return sinkB.recv.size;
    };
    assert.equal(await run(false), 1);
    assert.equal(await run(true), 0);
  });

  it("start rejeita quando a configuração falha", async () => {
    relay = new Relay();
    const session = new E2eeSession({ roomCode: "sala-1", selfId: "X", sink: new FakeSink() });
    relay.sessions.push(session);
    const orig = crypto.subtle.generateKey;
    crypto.subtle.generateKey = (() => Promise.reject(new Error("no ecdh"))) as typeof orig;
    try {
      await assert.rejects(session.start(() => {}), /no ecdh/);
    } finally {
      crypto.subtle.generateKey = orig;
    }
  });
});
