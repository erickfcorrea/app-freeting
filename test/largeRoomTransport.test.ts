import assert from "node:assert/strict";
import { test } from "node:test";
import { createLazyLivekitTransport, type LargeRoomTransport, type LivekitTransportOptions } from "../src/services/rtc/largeRoomTransport";
import { LivekitStartError } from "../src/services/rtc/livekitApi";

const opts: LivekitTransportOptions = {
  roomCode: "abc-defg-hij",
  peerId: "p1",
  peerKey: "k",
  onRemoteStream: () => {},
  onRemoteGone: () => {},
  onDropped: () => {},
};

test("lazy transport: keys set before the module loads reach it in order", async () => {
  const calls: string[] = [];
  class Fake implements LargeRoomTransport {
    async start() { calls.push("start"); }
    async stop() { calls.push("stop"); }
    async replaceLocal() {}
    setLayers() { calls.push("layers"); }
    setReceiveKey(id: number) { calls.push(`recv:${id}`); }
    setSendKey(id: number) { calls.push(`send:${id}`); }
  }
  const t = createLazyLivekitTransport(opts, async () => ({ LivekitTransport: Fake }));
  t.setReceiveKey(0, {} as CryptoKey, new ArrayBuffer(32));
  t.setSendKey(0, {} as CryptoKey, new ArrayBuffer(32));
  await t.start({} as MediaStream);
  t.setLayers(new Map());
  await t.stop();
  assert.deepEqual(calls, ["recv:0", "send:0", "start", "layers", "stop"]);
});

test("lazy transport: module load failure is a non-unavailability start error", async () => {
  const t = createLazyLivekitTransport(opts, () => Promise.reject(new Error("ChunkLoadError")));
  await assert.rejects(t.start({} as MediaStream), (e: unknown) => e instanceof LivekitStartError && e.failure === "other");
  await t.stop(); // never throws
});
