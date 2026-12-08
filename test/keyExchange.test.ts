import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decryptFrame, encryptFrame } from "../src/services/rtc/e2ee/frameCrypto";
import { generateIdentity, generateRoomKey, supportsE2ee, unwrapRoomKey, wrapRoomKey } from "../src/services/rtc/e2ee/keyExchange";

const AAD = { roomCode: "sala-1", keyId: 3 };

describe("keyExchange", () => {
  it("A embrulha para B; B desembrulha com a pública de A e decifra quadros de A", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const room = await generateRoomKey();
    assert.equal(room.raw.byteLength, 32);
    const msg = await wrapRoomKey(room.raw, a.keyPair.privateKey, b.publicKeyB64, AAD);
    const keyAtB = await unwrapRoomKey(msg, b.keyPair.privateKey, a.publicKeyB64, AAD);
    const data = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 11, 12]).buffer;
    const enc = await encryptFrame(data, room.key, 3, 3);
    const dec = await decryptFrame(enc, new Map([[3, keyAtB]]), 3);
    assert.deepEqual(new Uint8Array(dec!), new Uint8Array(data));
  });

  it("C com outra identidade não desembrulha", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const c = await generateIdentity();
    const room = await generateRoomKey();
    const msg = await wrapRoomKey(room.raw, a.keyPair.privateKey, b.publicKeyB64, AAD);
    await assert.rejects(unwrapRoomKey(msg, c.keyPair.privateKey, a.publicKeyB64, AAD));
  });

  it("chave embrulhada não é aceita sob outro keyId ou outra sala", async () => {
    const a = await generateIdentity();
    const b = await generateIdentity();
    const room = await generateRoomKey();
    const msg = await wrapRoomKey(room.raw, a.keyPair.privateKey, b.publicKeyB64, AAD);
    await assert.rejects(unwrapRoomKey(msg, b.keyPair.privateKey, a.publicKeyB64, { roomCode: "sala-1", keyId: 4 }));
    await assert.rejects(unwrapRoomKey(msg, b.keyPair.privateKey, a.publicKeyB64, { roomCode: "sala-2", keyId: 3 }));
  });

  it("supportsE2ee é seguro no servidor", () => {
    assert.equal(supportsE2ee(), false);
  });
});
