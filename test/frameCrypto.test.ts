import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decryptFrame, encryptFrame, unencryptedBytes } from "../src/services/rtc/e2ee/frameCrypto";

const newKey = () =>
  crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);

const frame = (n: number) => {
  const a = new Uint8Array(n);
  for (let i = 0; i < n; i++) a[i] = (i * 7 + 3) & 0xff;
  return a.buffer;
};

describe("frameCrypto", () => {
  it("unencryptedBytes segue o layout de cabeçalho claro", () => {
    assert.equal(unencryptedBytes("audio", false), 1);
    assert.equal(unencryptedBytes("audio", true), 1);
    assert.equal(unencryptedBytes("video", true), 10);
    assert.equal(unencryptedBytes("video", false), 3);
  });

  it("ida e volta de quadro de vídeo-chave preserva os 10 bytes em claro", async () => {
    const key = await newKey();
    const original = frame(200);
    const enc = await encryptFrame(original, key, 1, 10);
    const encBytes = new Uint8Array(enc);
    assert.deepEqual(encBytes.slice(0, 10), new Uint8Array(original).slice(0, 10));
    assert.equal(enc.byteLength, 200 + 16 + 12 + 1);
    assert.equal(encBytes[encBytes.length - 1], 1);
    assert.notDeepEqual(encBytes.slice(10, 200), new Uint8Array(original).slice(10, 200));
    const dec = await decryptFrame(enc, new Map([[1, key]]), 10);
    assert.ok(dec);
    assert.deepEqual(new Uint8Array(dec), new Uint8Array(original));
  });

  it("IVs diferentes a cada quadro", async () => {
    const key = await newKey();
    const a = new Uint8Array(await encryptFrame(frame(50), key, 1, 3));
    const b = new Uint8Array(await encryptFrame(frame(50), key, 1, 3));
    assert.notDeepEqual(a.slice(-13, -1), b.slice(-13, -1));
  });

  it("alterar 1 byte do cabeçalho claro falha (AAD)", async () => {
    const key = await newKey();
    const enc = new Uint8Array(await encryptFrame(frame(100), key, 1, 10));
    enc[2] ^= 0x01;
    assert.equal(await decryptFrame(enc.buffer, new Map([[1, key]]), 10), null);
  });

  it("keyId desconhecido → null; sobreposição de chaves na rotação", async () => {
    const k1 = await newKey();
    const k2 = await newKey();
    const enc = await encryptFrame(frame(80), k1, 1, 1);
    assert.equal(await decryptFrame(enc, new Map([[2, k2]]), 1), null);
    const dec = await decryptFrame(enc, new Map([[1, k1], [2, k2]]), 1);
    assert.deepEqual(new Uint8Array(dec!), new Uint8Array(frame(80)));
  });

  it("quadro curto demais → null", async () => {
    const key = await newKey();
    assert.equal(await decryptFrame(new Uint8Array(5).buffer, new Map([[1, key]]), 1), null);
  });
});
