import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AVATAR_COLORS,
  FILE_CHUNK_MAX_B64_CHARS,
  FILE_CHUNK_RAW_BYTES,
  base64ToUint8,
  buildFallbackIceServers,
  pickAvatarColor,
  uint8ToBase64,
} from "../src/services/rtc/engineHelpers";

describe("engineHelpers (WebRTC)", () => {
  it("uint8ToBase64/base64ToUint8 fazem ida e volta com todos os bytes", () => {
    const bytes = new Uint8Array(256).map((_, i) => i);
    assert.deepEqual(base64ToUint8(uint8ToBase64(bytes)), bytes);
  });

  it("um pedaço cheio de arquivo cabe no teto de base64 por pacote", () => {
    const chunk = new Uint8Array(FILE_CHUNK_RAW_BYTES).fill(255);
    assert.ok(uint8ToBase64(chunk).length <= FILE_CHUNK_MAX_B64_CHARS);
  });

  it("pickAvatarColor é determinística e usa a paleta", () => {
    assert.equal(pickAvatarColor("peer-abc"), pickAvatarColor("peer-abc"));
    for (const seed of ["a", "peer-1", "x".repeat(200), ""]) assert.ok(AVATAR_COLORS.includes(pickAvatarColor(seed)));
  });

  it("fallback de ICE sempre traz ao menos um servidor STUN", () => {
    const servers = buildFallbackIceServers();
    assert.ok(servers.some((s) => [s.urls].flat().some((u) => String(u).startsWith("stun:"))));
  });
});
