import { test } from "node:test";
import assert from "node:assert/strict";
import { isViewTier, localViewTiers, videoBudget } from "../src/services/rtc/p2pQuality";

const base = {
  remoteIds: ["a", "b", "c", "d", "e"],
  visibleIds: null,
  pinnedId: null,
  screenSharerId: null,
  thumbnailsHidden: false,
  dataSaver: false,
};

test("peers off the current grid page are hidden, the rest are thumbnails", () => {
  const t = localViewTiers({ ...base, visibleIds: new Set(["a", "b", "c"]) });
  assert.deepEqual(Object.fromEntries(t), { a: "thumb", b: "thumb", c: "thumb", d: "hidden", e: "hidden" });
});

test("pinned peer is focus; with two or fewer visible remotes everyone is focus", () => {
  assert.equal(localViewTiers({ ...base, pinnedId: "c" }).get("c"), "focus");
  const two = localViewTiers({ ...base, remoteIds: ["a", "b"] });
  assert.deepEqual(Object.fromEntries(two), { a: "focus", b: "focus" });
});

test("pinned peer outside the grid page is still focus", () => {
  const t = localViewTiers({ ...base, visibleIds: new Set(["a", "b"]), pinnedId: "e" });
  assert.equal(t.get("e"), "focus");
  assert.equal(t.get("d"), "hidden");
});

test("data saver never asks for focus", () => {
  const t = localViewTiers({ ...base, remoteIds: ["a"], pinnedId: "a", dataSaver: true });
  assert.equal(t.get("a"), "thumb");
});

test("screen sharer is focus; hidden thumbnails hide everyone else", () => {
  const t = localViewTiers({ ...base, screenSharerId: "b", thumbnailsHidden: true });
  assert.equal(t.get("b"), "focus");
  assert.equal(t.get("a"), "hidden");
  const shown = localViewTiers({ ...base, screenSharerId: "b" });
  assert.equal(shown.get("a"), "thumb");
});

test("hidden tier turns the encoder off; focus gets more than thumbnail", () => {
  assert.equal(videoBudget({ totalPeers: 7, tier: "hidden", sharingScreen: false }).active, false);
  const focus = videoBudget({ totalPeers: 7, tier: "focus", sharingScreen: false });
  const thumb = videoBudget({ totalPeers: 7, tier: "thumb", sharingScreen: false });
  assert.ok(focus.active && thumb.active);
  assert.ok(focus.maxBitrate > thumb.maxBitrate);
  assert.equal(thumb.maxBitrate, 340_000);
});

test("no hint from the other side keeps the room-size rule", () => {
  assert.equal(videoBudget({ totalPeers: 4, tier: null, sharingScreen: false }).maxBitrate, 720_000);
  assert.equal(videoBudget({ totalPeers: 12, tier: null, sharingScreen: false }).maxBitrate, 190_000);
});

test("screen sharing ignores the tier", () => {
  const b = videoBudget({ totalPeers: 9, tier: "hidden", sharingScreen: true });
  assert.equal(b.active, true);
  assert.equal(b.maxBitrate, 1_200_000);
});

test("isViewTier only accepts known tiers", () => {
  assert.ok(isViewTier("focus"));
  assert.ok(!isViewTier("FOCUS"));
  assert.ok(!isViewTier(null));
});
