/**
 * Per-frame AES-GCM encryption for insertable streams / RTCRtpScriptTransform.
 *
 * Encrypted frame layout:
 *   [clear header (clearBytes)][ciphertext + 16-byte tag][iv (12 bytes)][keyId (1 byte)]
 *
 * The clear header is left readable so the SFU/decoder can still parse codec
 * framing (e.g. VP8 payload descriptor), and it is bound to the ciphertext as
 * AES-GCM additionalData, so tampering with it makes decryption fail.
 */

export const IV_LENGTH = 12;
const KEY_ID_LENGTH = 1;
const TAG_LENGTH = 16;

export type MediaKind = "audio" | "video";

export function unencryptedBytes(kind: MediaKind, isKeyFrame: boolean): number {
  if (kind === "audio") return 1;
  return isKeyFrame ? 10 : 3;
}

export async function encryptFrame(
  data: ArrayBuffer,
  key: CryptoKey,
  keyId: number,
  clearBytes: number,
): Promise<ArrayBuffer> {
  if (!Number.isInteger(keyId) || keyId < 0 || keyId > 255) throw new RangeError("keyId must be 0..255");
  const src = new Uint8Array(data);
  const clear = Math.min(clearBytes, src.byteLength);
  const header = src.subarray(0, clear);
  // Fresh random 96-bit IV per frame (never reused with the same key in practice).
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: header }, key, src.subarray(clear)),
  );
  const out = new Uint8Array(clear + ciphertext.byteLength + IV_LENGTH + KEY_ID_LENGTH);
  out.set(header, 0);
  out.set(ciphertext, clear);
  out.set(iv, clear + ciphertext.byteLength);
  out[out.length - 1] = keyId;
  return out.buffer;
}

export async function decryptFrame(
  data: ArrayBuffer,
  keys: Map<number, CryptoKey>,
  clearBytes: number,
): Promise<ArrayBuffer | null> {
  const src = new Uint8Array(data);
  if (src.byteLength < clearBytes + TAG_LENGTH + IV_LENGTH + KEY_ID_LENGTH) return null;
  const keyId = src[src.byteLength - 1];
  const key = keys.get(keyId);
  if (!key) return null;
  const ivStart = src.byteLength - KEY_ID_LENGTH - IV_LENGTH;
  const header = src.subarray(0, clearBytes);
  const iv = src.slice(ivStart, ivStart + IV_LENGTH);
  try {
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: header },
        key,
        src.subarray(clearBytes, ivStart),
      ),
    );
    const out = new Uint8Array(clearBytes + plain.byteLength);
    out.set(header, 0);
    out.set(plain, clearBytes);
    return out.buffer;
  } catch {
    return null;
  }
}
