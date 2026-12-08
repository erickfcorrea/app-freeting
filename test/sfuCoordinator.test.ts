import { test } from "node:test";
import assert from "node:assert/strict";
import {
  KeyTap,
  SfuCoordinator,
  SFU_RETRY_MS,
  UNAVAILABLE_HUB_DEADLINE_MS,
  UNAVAILABLE_REPORT_RETRY_MS,
  type SfuDeps,
  type SfuHost,
} from "../src/services/rtc/sfuCoordinator";
import { LivekitStartError } from "../src/services/rtc/livekitApi";
import type { LargeRoomTransport, LivekitTransportOptions } from "../src/services/rtc/largeRoomTransport";
import type { TransportNoticeKind } from "../src/services/rtc/roomTypes";

type Log = {
  notices: { kind: TransportNoticeKind; fatal?: boolean }[];
  leaves: number;
  rebuilds: number;
  sent: unknown[];
  starts: number;
  states?: string[];
  captions?: string[];
  reports?: number;
  /** "send:<id>" / "recv:<id>" for every key the transport got, with its raw byte length. */
  keys?: string[];
};

function fakeHost(log: Log, opts: { peers: string[]; p2pLive: string[] }): SfuHost {
  return {
    roomCode: "abc-defg-hij",
    localId: "peer_a",
    peerKey: () => "k",
    outboundStream: () => ({}) as MediaStream,
    sendToHub: (sig) => log.sent.push(sig),
    notice: (kind, fatal) => log.notices.push(fatal ? { kind, fatal } : { kind }),
    state: (mode, e2ee) => log.states?.push(`${mode}:${e2ee}`),
    remoteStream: () => {},
    remotePeers: () => opts.peers.map((id) => ({ id, isScreenSharing: false })),
    visiblePeerIds: () => null,
    p2pMediaPeers: () => opts.p2pLive,
    closeP2pMedia: () => {},
    rebuildP2p: () => {
      log.rebuilds++;
    },
    deliverChat: () => {},
    deliverCaption: (e) => log.captions?.push(e.text),
    leave: () => {
      log.leaves++;
    },
  };
}

const fakeE2ee = () => ({ start: async () => {}, onSignal: async () => {}, onPeerLeft: async () => {}, stop: () => {} });

/** Fake LiveKit transport: `start` runs `onStart`; keys and layers are recorded in the log. */
function fakeTransport(
  log: Log,
  onStart: () => Promise<void> = async () => {},
  grab?: (o: LivekitTransportOptions) => void
) {
  return (o: LivekitTransportOptions): LargeRoomTransport => {
    log.starts++;
    grab?.(o);
    return {
      start: onStart,
      stop: async () => {},
      replaceLocal: async () => {},
      setLayers: () => {},
      setReceiveKey: (id, _k, raw) => log.keys?.push(`recv:${id}:${raw.byteLength}`),
      setSendKey: (id, _k, raw) => log.keys?.push(`send:${id}:${raw.byteLength}`),
    };
  };
}

function deps(
  log: Log,
  createTransport: SfuDeps["createTransport"],
  onTap?: (t: KeyTap) => void,
  reportOk = true
): SfuDeps {
  return {
    supportsE2ee: () => true,
    createTransport,
    createE2ee: (o) => {
      onTap?.(o.sink as KeyTap);
      return fakeE2ee();
    },
    reportUnavailable: async () => {
      log.reports = (log.reports ?? 0) + 1;
      return reportOk;
    },
  };
}

/** A start that always fails with a non-unavailability error (e.g. E2EE setup). */
function failingDeps(log: Log, startGate?: Promise<void>): SfuDeps {
  return deps(
    log,
    fakeTransport(log, async () => {
      await startGate;
      throw new LivekitStartError("other", "e2ee: enable");
    })
  );
}

const flush = () => new Promise<void>((r) => setImmediate(r));
const settle = async () => {
  for (let i = 0; i < 20; i++) await flush();
};
/** WebCrypto roda fora do loop de eventos: espera o resultado em vez de contar voltas. */
const waitFor = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
};
const newLog = (): Log => ({ notices: [], leaves: 0, rebuilds: 0, sent: [], starts: 0 });

test("room on SFU + E2EE start fails twice: one retry after 3 s, then fatal notice and leave", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const log = newLog();
  const c = new SfuCoordinator(fakeHost(log, { peers: ["peer_b"], p2pLive: [] }), failingDeps(log));
  assert.equal(c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" }), true);
  await flush();
  assert.equal(log.starts, 1);
  assert.equal(log.leaves, 0);
  assert.deepEqual(log.notices, []);
  t.mock.timers.tick(SFU_RETRY_MS - 1);
  await flush();
  assert.equal(log.starts, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(log.starts, 2);
  assert.deepEqual(log.notices, [{ kind: "sfu-unavailable", fatal: true }]);
  assert.equal(log.leaves, 1);
  assert.equal(log.rebuilds, 0);
});

test("room back on P2P while start fails: mesh rebuilt for peers without P2P media", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const log = newLog();
  const c = new SfuCoordinator(fakeHost(log, { peers: ["peer_b", "peer_c"], p2pLive: ["peer_b"] }), failingDeps(log, gate));
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "p2p" });
  const rebuildsAfterReturn = log.rebuilds;
  assert.equal(rebuildsAfterReturn, 1); // the return itself rebuilds
  release();
  await flush();
  assert.equal(c.mode, "p2p");
  assert.equal(log.rebuilds, 2); // peer_c still has no P2P media after the failure
  assert.equal(log.leaves, 0);
  assert.ok(!log.notices.some((n) => n.fatal));
});

test("chat while the room is on SFU and the local transport failed is never sent in clear", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const log = newLog();
  const c = new SfuCoordinator(fakeHost(log, { peers: ["peer_b"], p2pLive: [] }), failingDeps(log));
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush(); // first start failed, retry pending
  assert.equal(c.mode, "sfu");
  c.sendChat({ id: "m1", senderId: "peer_a", senderName: "A", text: "segredo", timestamp: "" });
  t.mock.timers.tick(SFU_RETRY_MS);
  await flush(); // second failure: fatal
  c.sendChat({ id: "m2", senderId: "peer_a", senderName: "A", text: "segredo 2", timestamp: "" });
  const clear = log.sent.filter((s) => JSON.stringify(s).includes("segredo"));
  assert.deepEqual(clear, []);
});

test("a data-only (file) connection closing needs media back only when the room is on P2P", () => {
  const log = newLog();
  const c = new SfuCoordinator(fakeHost(log, { peers: ["peer_b"], p2pLive: [] }), failingDeps(log, new Promise(() => {})));
  assert.equal(c.needsMediaAfterDataOnly(), true);
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  assert.equal(c.needsMediaAfterDataOnly(), false);
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "p2p" });
  assert.equal(c.needsMediaAfterDataOnly(), true);
});

test("sealed chat with no keys yet is held, not shown as e2ee1: text", async () => {
  const log = newLog();
  const delivered: string[] = [];
  const host = { ...fakeHost(log, { peers: ["peer_b"], p2pLive: [] }), deliverChat: (m: { text: string }) => delivered.push(m.text) };
  const c = new SfuCoordinator(host, failingDeps(log, new Promise(() => {})));
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  const msg = { id: "m9", senderId: "peer_b", senderName: "B", text: "e2ee1:AAAA", timestamp: "" };
  assert.equal(c.isSealedChat(msg), true);
  c.receiveSealedChat(msg);
  await flush();
  assert.deepEqual(delivered, []);
});

test("UI state: sfu without key, then with key, then back to p2p (deduplicated)", async () => {
  const log = newLog();
  log.states = [];
  let tap: KeyTap | null = null;
  const d = deps(log, fakeTransport(log), (t) => (tap = t));
  const c = new SfuCoordinator(fakeHost(log, { peers: [], p2pLive: [] }), d);
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  assert.deepEqual(log.states, ["sfu:false"]);
  tap!.setReceiveKey(1, {} as CryptoKey, new ArrayBuffer(32));
  tap!.setSendKey(1, {} as CryptoKey, new ArrayBuffer(32));
  assert.deepEqual(log.states, ["sfu:false", "sfu:true"]);
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "p2p" });
  assert.deepEqual(log.states, ["sfu:false", "sfu:true", "p2p:false"]);
});

test("captions in a room on SFU: queued without key, sealed with key, opened on receipt", async () => {
  const log = newLog();
  log.captions = [];
  let tap: KeyTap | null = null;
  const d = deps(log, fakeTransport(log), (t) => (tap = t));
  const c = new SfuCoordinator(fakeHost(log, { peers: [], p2pLive: [] }), d);
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  const entry = { id: "cap_1", speakerName: "Ana", text: "fala secreta", timestamp: "10:00" };

  // no key yet: nothing leaves, in clear or otherwise
  c.sendCaption(entry);
  await flush();
  assert.deepEqual(log.sent, []);

  // key arrives: queued caption goes out sealed
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  tap!.setSendKey(1, key, new ArrayBuffer(32));
  tap!.setReceiveKey(1, key, new ArrayBuffer(32));
  await waitFor(() => log.sent.length >= 1);
  assert.equal(log.sent.length, 1);
  const out = log.sent[0] as { type: string; entry: { text: string; speakerName: string } };
  assert.equal(out.type, "CAPTION");
  assert.ok(out.entry.text.startsWith("e2ee1:"));
  assert.ok(!JSON.stringify(log.sent).includes("fala secreta"));
  assert.ok(out.entry.text.length <= 500);

  // with key: sent sealed straight away
  c.sendCaption({ ...entry, id: "cap_2" });
  await waitFor(() => log.sent.length >= 2);
  assert.equal(log.sent.length, 2);
  assert.ok(!JSON.stringify(log.sent).includes("fala secreta"));

  // receipt: a sealed caption is recognised and opened
  const sealed = { ...entry, id: "cap_1", text: out.entry.text };
  assert.equal(c.isSealedCaption(sealed), true);
  assert.equal(c.isSealedCaption(entry), false);
  c.receiveSealedCaption(sealed);
  await waitFor(() => (log.captions?.length ?? 0) > 0);
  assert.deepEqual(log.captions, ["fala secreta"]);
});

test("dispose in SFU mode tells the UI the room is back on p2p", async () => {
  const log = newLog();
  log.states = [];
  const c = new SfuCoordinator(fakeHost(log, { peers: [], p2pLive: [] }), failingDeps(log, new Promise(() => {})));
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  c.dispose();
  assert.equal(log.states![log.states!.length - 1], "p2p:false");
});

/** Pieces that start fine and expose the KeyTap. */
function okDeps(onTap: (t: KeyTap) => void, log: Log = newLog()): SfuDeps {
  return deps(log, fakeTransport(log), onTap);
}

test("sealed chat after the return to P2P: opened with a held key, otherwise dropped (never shown sealed)", async () => {
  const log = newLog();
  const delivered: string[] = [];
  let tap: KeyTap | null = null;
  const host = { ...fakeHost(log, { peers: [], p2pLive: [] }), deliverChat: (m: { text: string }) => delivered.push(m.text) };
  const c = new SfuCoordinator(host, okDeps((t) => (tap = t)));
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  tap!.setSendKey(1, key, new ArrayBuffer(32));
  tap!.setReceiveKey(1, key, new ArrayBuffer(32));
  c.sendChat({ id: "m1", senderId: "peer_a", senderName: "A", text: "ola", timestamp: "" });
  await waitFor(() => log.sent.length > 0);
  const sealedText = (log.sent[0] as { message: { text: string } }).message.text;
  assert.ok(sealedText.startsWith("e2ee1:"));

  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "p2p" });
  await settle();
  const late = { id: "m1", senderId: "peer_b", senderName: "B", text: sealedText, timestamp: "" };
  assert.equal(c.isSealedChat(late), true);
  c.receiveSealedChat(late);
  await waitFor(() => delivered.length > 0);
  assert.deepEqual(delivered, ["ola"]);

  // A key we never had: dropped silently
  c.receiveSealedChat({ ...late, id: "m2", text: "e2ee1:AAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
  await settle();
  assert.deepEqual(delivered, ["ola"]);
});

test("sealed chat in a room that never used the SFU is dropped, not shown", async () => {
  const log = newLog();
  const delivered: string[] = [];
  const host = { ...fakeHost(log, { peers: [], p2pLive: [] }), deliverChat: (m: { text: string }) => delivered.push(m.text) };
  const c = new SfuCoordinator(host, failingDeps(log));
  const msg = { id: "m3", senderId: "peer_b", senderName: "B", text: "e2ee1:AAAA", timestamp: "" };
  assert.equal(c.isSealedChat(msg), true);
  c.receiveSealedChat(msg);
  await settle();
  assert.deepEqual(delivered, []);
});

test("start succeeds: transport starts once, layers refreshed, no notices, P2P breaks only after SFU video", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const log = newLog();
  const closed: string[] = [];
  let opts: LivekitTransportOptions | null = null;
  const host = { ...fakeHost(log, { peers: ["peer_b"], p2pLive: ["peer_b"] }), closeP2pMedia: (id: string) => closed.push(id) };
  const c = new SfuCoordinator(host, deps(log, fakeTransport(log, async () => {}, (o) => (opts = o))));
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  assert.equal(log.starts, 1);
  assert.equal(opts!.peerId, "peer_a");
  assert.equal(opts!.peerKey, "k");
  assert.deepEqual(closed, []);
  const stream = { getVideoTracks: () => [{}] } as unknown as MediaStream;
  opts!.onRemoteStream("peer_b", stream);
  assert.deepEqual(closed, ["peer_b"]);
  assert.equal(c.hasSfuStream("peer_b"), true);
  assert.deepEqual(log.notices, []);
  assert.equal(log.leaves, 0);
  c.dispose();
});

test("token 503 livekit_unavailable: reports /unavailable, keeps the call on P2P, no retry, no fatal", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const log = newLog();
  const c = new SfuCoordinator(
    fakeHost(log, { peers: ["peer_b", "peer_c"], p2pLive: ["peer_b"] }),
    deps(log, fakeTransport(log, async () => {
      throw new LivekitStartError("unavailable", "livekit token 503 livekit_unavailable");
    }))
  );
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  assert.equal(log.reports, 1);
  assert.equal(log.rebuilds, 1); // peer_c had no P2P media
  t.mock.timers.tick(SFU_RETRY_MS * 3);
  await flush();
  assert.equal(log.starts, 1);
  assert.equal(log.leaves, 0);
  assert.deepEqual(log.notices, []);
  // the hub answers: back to P2P with data saver + notice
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "p2p", reason: "unavailable" });
  assert.equal(c.mode, "p2p");
  assert.equal(c.videoCapped, true);
  assert.deepEqual(log.notices, [{ kind: "livekit-unavailable" }]);
  assert.equal(log.leaves, 0);
});

test("LiveKit connection error: reports /unavailable and stays in the call", async () => {
  const log = newLog();
  const c = new SfuCoordinator(
    fakeHost(log, { peers: ["peer_b"], p2pLive: ["peer_b"] }),
    deps(log, fakeTransport(log, async () => {
      throw new LivekitStartError("unavailable", "livekit connect");
    }))
  );
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  assert.equal(log.reports, 1);
  assert.equal(log.rebuilds, 0); // every peer still has P2P media
  assert.equal(log.leaves, 0);
  assert.ok(!log.notices.some((n) => n.fatal));
});

test("LiveKit drops us after a good start: reported once, P2P rebuilt, no leave", async () => {
  const log = newLog();
  let opts: LivekitTransportOptions | null = null;
  const c = new SfuCoordinator(
    fakeHost(log, { peers: ["peer_b"], p2pLive: [] }),
    deps(log, fakeTransport(log, async () => {}, (o) => (opts = o)))
  );
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  opts!.onDropped();
  opts!.onDropped();
  assert.equal(log.reports, 1);
  assert.equal(log.rebuilds, 1);
  assert.equal(log.leaves, 0);
  c.dispose();
});

test("key install and rotation reach the transport with the raw bytes", async () => {
  const log = newLog();
  log.keys = [];
  let tap: KeyTap | null = null;
  const c = new SfuCoordinator(fakeHost(log, { peers: [], p2pLive: [] }), deps(log, fakeTransport(log), (t) => (tap = t)));
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  const k = {} as CryptoKey;
  tap!.setReceiveKey(0, k, new ArrayBuffer(32));
  tap!.setSendKey(0, k, new ArrayBuffer(32));
  tap!.setReceiveKey(1, k, new ArrayBuffer(32)); // rotation: receive first
  tap!.setSendKey(1, k, new ArrayBuffer(32)); // then switch the sender
  assert.deepEqual(log.keys, ["recv:0:32", "send:0:32", "recv:1:32", "send:1:32"]);
  c.dispose();
});

test("TRANSPORT_MODE p2p/unavailable in a P2P room: notice once, no rebuild, no start, no report", async () => {
  const log = newLog();
  const c = new SfuCoordinator(fakeHost(log, { peers: ["peer_b"], p2pLive: ["peer_b"] }), failingDeps(log));
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "p2p", reason: "unavailable" });
  assert.deepEqual(log.notices, [{ kind: "livekit-unavailable" }]);
  assert.equal(log.rebuilds, 0);
  assert.equal(log.starts, 0);
  assert.equal(log.reports, undefined);
  assert.equal(c.mode, "p2p");
});

test("SFU_TRACKS / ROOM_ENDED are no longer handled", () => {
  const log = newLog();
  const c = new SfuCoordinator(fakeHost(log, { peers: [], p2pLive: [] }), failingDeps(log));
  assert.equal(c.handleHubMessage({ type: "ROOM_ENDED", reason: "quota" }), false);
  assert.equal(c.handleHubMessage({ type: "SFU_TRACKS", peerId: "p", sessionId: "s", tracks: [] }), false);
});

const unavailableStart = async () => {
  throw new LivekitStartError("unavailable", "livekit connect");
};

test("/unavailable fails twice and the hub never moves the room: retry after 2 s, fatal leave at 10 s", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const log = newLog();
  const c = new SfuCoordinator(
    fakeHost(log, { peers: ["peer_b"], p2pLive: ["peer_b"] }),
    deps(log, fakeTransport(log, unavailableStart), undefined, false)
  );
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  await flush();
  assert.equal(log.reports, 1);
  t.mock.timers.tick(UNAVAILABLE_REPORT_RETRY_MS);
  await flush();
  assert.equal(log.reports, 2);
  t.mock.timers.tick(UNAVAILABLE_HUB_DEADLINE_MS - UNAVAILABLE_REPORT_RETRY_MS - 1);
  await flush();
  assert.equal(log.leaves, 0);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(log.reports, 2);
  assert.deepEqual(log.notices, [{ kind: "sfu-unavailable", fatal: true }]);
  assert.equal(log.leaves, 1);
});

test("hub moves the room to P2P within 10 s: no retry, no fatal leave", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const log = newLog();
  const c = new SfuCoordinator(
    fakeHost(log, { peers: ["peer_b"], p2pLive: ["peer_b"] }),
    deps(log, fakeTransport(log, unavailableStart), undefined, false)
  );
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  await flush();
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "p2p", reason: "unavailable" });
  t.mock.timers.tick(UNAVAILABLE_HUB_DEADLINE_MS * 2);
  await flush();
  assert.equal(log.reports, 1);
  assert.equal(log.leaves, 0);
  assert.deepEqual(log.notices, [{ kind: "livekit-unavailable" }]);
});
