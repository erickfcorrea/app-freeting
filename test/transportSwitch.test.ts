import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveTransportSwitch,
  sealChatText,
  openChatText,
  SEALED_CHAT_PREFIX,
  MAX_SEALED_CHAT_CHARS,
  sdpHasMedia,
} from "../src/services/rtc/transportSwitch";

test("p2p + sfu -> start-sfu", () => {
  assert.equal(resolveTransportSwitch("p2p", { mode: "sfu" }), "start-sfu");
});

test("sfu + sfu -> noop", () => {
  assert.equal(resolveTransportSwitch("sfu", { mode: "sfu" }), "noop");
});

test("sfu + p2p unavailable -> return-p2p", () => {
  assert.equal(resolveTransportSwitch("sfu", { mode: "p2p", reason: "unavailable" }), "return-p2p");
});

test("sfu + p2p without reason (resume abandoned) -> return-p2p", () => {
  assert.equal(resolveTransportSwitch("sfu", { mode: "p2p" }), "return-p2p");
});

test("p2p + p2p -> noop", () => {
  assert.equal(resolveTransportSwitch("p2p", { mode: "p2p" }), "noop");
  assert.equal(resolveTransportSwitch("p2p", { mode: "p2p", reason: "unavailable" }), "noop");
});

async function roomKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

test("sealed chat round-trips with the room key and hides the text", async () => {
  const key = await roomKey();
  const sealed = await sealChatText("msg_1", "olá, segredo", key, 3);
  assert.ok(sealed.startsWith(SEALED_CHAT_PREFIX));
  assert.ok(!sealed.includes("segredo"));
  assert.ok(sealed.length <= MAX_SEALED_CHAT_CHARS);
  const opened = await openChatText("msg_1", sealed, new Map([[3, key]]));
  assert.deepEqual(opened, { ok: true, text: "olá, segredo" });
});

test("sealed chat: unknown key id is reported as missing-key, wrong id or key fails", async () => {
  const key = await roomKey();
  const other = await roomKey();
  const sealed = await sealChatText("msg_2", "oi", key, 1);
  assert.deepEqual(await openChatText("msg_2", sealed, new Map()), { ok: false, reason: "missing-key" });
  assert.deepEqual(await openChatText("msg_2", sealed, new Map([[1, other]])), { ok: false, reason: "invalid" });
  // The id is bound inside the ciphertext: replaying under another id fails.
  assert.deepEqual(await openChatText("msg_X", sealed, new Map([[1, key]])), { ok: false, reason: "invalid" });
});

test("sealed chat fits the hub's 2000-char text limit even for long multibyte text", async () => {
  const key = await roomKey();
  const sealed = await sealChatText("msg_3", "ç".repeat(2000), key, 0);
  assert.ok(sealed.length <= MAX_SEALED_CHAT_CHARS);
  const opened = await openChatText("msg_3", sealed, new Map([[0, key]]));
  assert.equal(opened.ok, true);
});

test("sdpHasMedia tells a data-only offer from a media offer", () => {
  assert.equal(sdpHasMedia("v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"), false);
  assert.equal(sdpHasMedia("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 x\r\n"), true);
  assert.equal(sdpHasMedia("v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n"), true);
});
