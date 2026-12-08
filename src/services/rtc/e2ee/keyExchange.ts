/**
 * Room-key exchange: ECDH P-256 shared secret -> HKDF-SHA-256 -> AES-GCM-256
 * wrapping key, used to send the room's media key to one peer.
 */

const HKDF_INFO = new TextEncoder().encode("freeting-e2ee-room-key-wrap-v1");
const HKDF_SALT = new Uint8Array(32);

function toB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function importRoomKey(raw: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function generateRoomKey(): Promise<{ key: CryptoKey; raw: ArrayBuffer }> {
  const raw = crypto.getRandomValues(new Uint8Array(32)).buffer;
  return { key: await importRoomKey(raw), raw };
}

export async function generateIdentity(): Promise<{ keyPair: CryptoKeyPair; publicKeyB64: string }> {
  const keyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const publicKeyB64 = toB64(await crypto.subtle.exportKey("raw", keyPair.publicKey));
  return { keyPair, publicKeyB64 };
}

async function deriveWrappingKey(myPrivate: CryptoKey, theirPublicB64: string): Promise<CryptoKey> {
  const theirPublic = await crypto.subtle.importKey(
    "raw",
    fromB64(theirPublicB64),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: theirPublic }, myPrivate, 256);
  const hkdfKey = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: HKDF_SALT, info: HKDF_INFO },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Binds a wrapped key to its room and keyId (AES-GCM additionalData) so it can't be replayed elsewhere. */
export type WrapAad = { roomCode: string; keyId: number };

function aadBytes(aad: WrapAad): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify(["freeting-e2ee-wrap-v1", aad.roomCode, aad.keyId])) as Uint8Array<ArrayBuffer>;
}

export async function wrapRoomKey(
  raw: ArrayBuffer,
  myPrivate: CryptoKey,
  theirPublicB64: string,
  aad: WrapAad,
): Promise<{ wrappedKey: string; iv: string }> {
  const wrappingKey = await deriveWrappingKey(myPrivate, theirPublicB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aadBytes(aad) }, wrappingKey, raw);
  return { wrappedKey: toB64(wrapped), iv: toB64(iv) };
}

/**
 * Raw room-key bytes (LiveKit derives its frame keys from them). Throws if the
 * message was not wrapped for this identity by the given sender, room and keyId.
 */
export async function unwrapRoomKeyRaw(
  msg: { wrappedKey: string; iv: string },
  myPrivate: CryptoKey,
  theirPublicB64: string,
  aad: WrapAad,
): Promise<ArrayBuffer> {
  const wrappingKey = await deriveWrappingKey(myPrivate, theirPublicB64);
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64(msg.iv), additionalData: aadBytes(aad) },
    wrappingKey,
    fromB64(msg.wrappedKey),
  );
}

/** Throws if the message was not wrapped for this identity by the given sender, room and keyId. */
export async function unwrapRoomKey(
  msg: { wrappedKey: string; iv: string },
  myPrivate: CryptoKey,
  theirPublicB64: string,
  aad: WrapAad,
): Promise<CryptoKey> {
  return importRoomKey(await unwrapRoomKeyRaw(msg, myPrivate, theirPublicB64, aad));
}

export function supportsE2ee(): boolean {
  if (typeof window === "undefined") return false;
  if ("RTCRtpScriptTransform" in window) return true;
  return typeof RTCRtpSender !== "undefined" && "createEncodedStreams" in RTCRtpSender.prototype;
}
