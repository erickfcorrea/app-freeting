import assert from "node:assert/strict";
import { before, test } from "node:test";
import { VideoQuality } from "livekit-client";
import { RemoteMedia, type VideoPubLike } from "../src/services/rtc/livekitTransport";

before(() => {
  // Node has no MediaStream: a stand-in that keeps its tracks.
  if (!("MediaStream" in globalThis)) {
    (globalThis as Record<string, unknown>).MediaStream = class {
      constructor(readonly tracks: unknown[] = []) {}
      getTracks() { return this.tracks; }
    };
  }
});

function pub() {
  const calls: string[] = [];
  const p: VideoPubLike = {
    setSubscribed: (on) => calls.push(on ? "sub" : "unsub"),
    setVideoQuality: (q) => calls.push(`q:${VideoQuality[q]}`),
  };
  return { p, calls };
}

const track = (id: string) => ({ id }) as unknown as MediaStreamTrack;

test("a video subscribed after setLayers gets the stored layer (off-page → unsubscribed, data saver → LOW)", () => {
  const m = new RemoteMedia(() => {}, () => {});
  m.setLayers(new Map([["off", null], ["saver", "low"], ["pinned", "high"]]), []);
  const off = pub();
  const saver = pub();
  const pinned = pub();
  m.applyLayer("off", off.p);
  m.applyLayer("saver", saver.p);
  m.applyLayer("pinned", pinned.p);
  assert.deepEqual(off.calls, ["unsub"]);
  assert.deepEqual(saver.calls, ["sub", "q:LOW"]);
  assert.deepEqual(pinned.calls, ["sub", "q:HIGH"]);
});

test("a peer setLayers has not named yet starts at LOW", () => {
  const m = new RemoteMedia(() => {}, () => {});
  const x = pub();
  m.applyLayer("new_peer", x.p);
  assert.deepEqual(x.calls, ["sub", "q:LOW"]);
});

test("setLayers re-applies to every current publication", () => {
  const m = new RemoteMedia(() => {}, () => {});
  const a = pub();
  m.setLayers(new Map([["a", "medium"]]), [["a", a.p]]);
  m.setLayers(new Map([["a", null]]), [["a", a.p]]);
  assert.deepEqual(a.calls, ["sub", "q:MEDIUM", "unsub"]);
});

test("unsubscribing a video-only peer does not make it gone; disconnect / unpublish-all does", () => {
  const gone: string[] = [];
  const streams: string[] = [];
  const m = new RemoteMedia((id) => streams.push(id), (id) => gone.push(id));
  m.subscribed("v", "t1", track("t1"));
  m.unsubscribed("v", "t1"); // our own setSubscribed(false)
  assert.deepEqual(gone, []);
  m.subscribed("v", "t1", track("t1"));
  m.unpublished("v", 1);
  assert.deepEqual(gone, []);
  m.unpublished("v", 0);
  assert.deepEqual(gone, ["v"]);
  m.subscribed("w", "t2", track("t2"));
  m.gone("w");
  assert.deepEqual(gone, ["v", "w"]);
  assert.deepEqual(streams, ["v", "v", "w"]);
});
