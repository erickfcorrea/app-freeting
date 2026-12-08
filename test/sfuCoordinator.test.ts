import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SfuCoordinator,
  SFU_RETRY_MS,
  type SfuDeps,
  type SfuHost,
} from "../src/services/rtc/sfuCoordinator";
import type { KeySink } from "../src/services/rtc/e2eeSession";
import type { TransportNoticeKind } from "../src/services/rtc/roomTypes";

type Log = {
  notices: { kind: TransportNoticeKind; fatal?: boolean }[];
  leaves: number;
  rebuilds: number;
  sent: unknown[];
  starts: number;
  states?: string[];
  captions?: string[];
};

function fakeHost(log: Log, opts: { peers: string[]; p2pLive: string[] }): SfuHost {
  return {
    roomCode: "abc-defg-hij",
    localId: "peer_a",
    peerKey: () => "k",
    iceServers: () => [],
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

const sink: KeySink = {
  setReceiveKey() {},
  setSendKey() {},
  attachSender() {},
  attachReceiver() {},
  close() {},
};

/** Pieces whose start always fails (e.g. 502 sfu_unavailable). */
function failingDeps(log: Log, startGate?: Promise<void>): SfuDeps {
  return {
    supportsE2ee: () => true,
    createKeySink: () => sink,
    createPieces: () => {
      log.starts++;
      return {
        e2ee: { start: async () => {}, onSignal: async () => {}, onPeerLeft: async () => {}, stop: () => {} },
        transport: {
          start: async () => {
            await startGate;
            throw new Error("sfu 502 sfu_unavailable");
          },
          stop: async () => {},
          onRemoteTracks: async () => {},
          onRemoteTracksRemoved: async () => {},
          setLayers: async () => {},
          replaceLocal: async () => {},
        },
      };
    },
  };
}

const flush = () => new Promise<void>((r) => setImmediate(r));
const settle = async () => {
  for (let i = 0; i < 20; i++) await flush();
};
const newLog = (): Log => ({ notices: [], leaves: 0, rebuilds: 0, sent: [], starts: 0 });

test("room on SFU + start fails twice: one retry after 3 s, then fatal notice and leave", async (t) => {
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
  let tap: import("../src/services/rtc/sfuCoordinator").KeyTap | null = null;
  const deps: SfuDeps = {
    supportsE2ee: () => true,
    createKeySink: () => sink,
    createPieces: (o) => {
      tap = o.keys as import("../src/services/rtc/sfuCoordinator").KeyTap;
      return {
        e2ee: { start: async () => {}, onSignal: async () => {}, onPeerLeft: async () => {}, stop: () => {} },
        transport: {
          start: async () => {},
          stop: async () => {},
          onRemoteTracks: async () => {},
          onRemoteTracksRemoved: async () => {},
          setLayers: async () => {},
          replaceLocal: async () => {},
        },
      };
    },
  };
  const c = new SfuCoordinator(fakeHost(log, { peers: [], p2pLive: [] }), deps);
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  assert.deepEqual(log.states, ["sfu:false"]);
  tap!.setReceiveKey(1, {} as CryptoKey);
  tap!.setSendKey(1, {} as CryptoKey);
  assert.deepEqual(log.states, ["sfu:false", "sfu:true"]);
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "p2p" });
  assert.deepEqual(log.states, ["sfu:false", "sfu:true", "p2p:false"]);
});

test("captions in a room on SFU: queued without key, sealed with key, opened on receipt", async () => {
  const log = newLog();
  log.captions = [];
  let tap: import("../src/services/rtc/sfuCoordinator").KeyTap | null = null;
  const deps: SfuDeps = {
    supportsE2ee: () => true,
    createKeySink: () => sink,
    createPieces: (o) => {
      tap = o.keys as import("../src/services/rtc/sfuCoordinator").KeyTap;
      return {
        e2ee: { start: async () => {}, onSignal: async () => {}, onPeerLeft: async () => {}, stop: () => {} },
        transport: {
          start: async () => {},
          stop: async () => {},
          onRemoteTracks: async () => {},
          onRemoteTracksRemoved: async () => {},
          setLayers: async () => {},
          replaceLocal: async () => {},
        },
      };
    },
  };
  const c = new SfuCoordinator(fakeHost(log, { peers: [], p2pLive: [] }), deps);
  c.handleHubMessage({ type: "TRANSPORT_MODE", mode: "sfu" });
  await flush();
  const entry = { id: "cap_1", speakerName: "Ana", text: "fala secreta", timestamp: "10:00" };

  // no key yet: nothing leaves, in clear or otherwise
  c.sendCaption(entry);
  await flush();
  assert.deepEqual(log.sent, []);

  // key arrives: queued caption goes out sealed
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  tap!.setSendKey(1, key);
  tap!.setReceiveKey(1, key);
  await settle();
  assert.equal(log.sent.length, 1);
  const out = log.sent[0] as { type: string; entry: { text: string; speakerName: string } };
  assert.equal(out.type, "CAPTION");
  assert.ok(out.entry.text.startsWith("e2ee1:"));
  assert.ok(!JSON.stringify(log.sent).includes("fala secreta"));
  assert.ok(out.entry.text.length <= 500);

  // with key: sent sealed straight away
  c.sendCaption({ ...entry, id: "cap_2" });
  await settle();
  assert.equal(log.sent.length, 2);
  assert.ok(!JSON.stringify(log.sent).includes("fala secreta"));

  // receipt: a sealed caption is recognised and opened
  const sealed = { ...entry, id: "cap_1", text: out.entry.text };
  assert.equal(c.isSealedCaption(sealed), true);
  assert.equal(c.isSealedCaption(entry), false);
  c.receiveSealedCaption(sealed);
  await settle();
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
