/**
 * Pure helpers for the P2P <-> SFU switch: the transport decision, sealed (E2EE)
 * chat text for SFU mode, and SDP sniffing for on-demand file-transfer PCs.
 */
import { decryptFrame, encryptFrame } from "./e2ee/frameCrypto";
import type { TransportMode } from "./roomTypes";

export type TransportSwitch = "noop" | "start-sfu" | "return-p2p";

/** What the engine must do on a hub TRANSPORT_MODE, given its current mode. */
export function resolveTransportSwitch(
  current: TransportMode,
  msg: { mode: TransportMode; reason?: "unavailable" }
): TransportSwitch {
  if (msg.mode === current) return "noop";
  return msg.mode === "sfu" ? "start-sfu" : "return-p2p";
}

/** Marks a CHAT_MESSAGE text that carries ciphertext instead of plain text. */
export const SEALED_CHAT_PREFIX = "e2ee1:";
/** The hub keeps at most 2000 characters of chat text. */
export const MAX_SEALED_CHAT_CHARS = 2000;
/** AES-GCM tag (16) + IV (12) + keyId byte (1) added by encryptFrame. */
const FRAME_OVERHEAD = 29;
/** The hub keeps at most 500 characters of caption text. */
export const MAX_SEALED_CAPTION_CHARS = 500;
const maxPlainBytes = (maxChars: number) =>
  Math.floor((maxChars - SEALED_CHAT_PREFIX.length) / 4) * 3 - FRAME_OVERHEAD;

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Encrypts `{ id, text }` with the room key (clearBytes 0). The id is bound inside
 * the ciphertext so a sealed text cannot be replayed under another message id.
 * Text too long for the hub limit once encrypted is cut at a code-point boundary.
 */
export async function sealChatText(
  id: string,
  text: string,
  key: CryptoKey,
  keyId: number,
  maxChars: number = MAX_SEALED_CHAT_CHARS
): Promise<string> {
  const MAX_PLAIN_BYTES = maxPlainBytes(maxChars);
  const enc = new TextEncoder();
  let chars = Array.from(text);
  let plain = enc.encode(JSON.stringify({ id, text }));
  while (plain.byteLength > MAX_PLAIN_BYTES && chars.length > 0) {
    const over = plain.byteLength - MAX_PLAIN_BYTES;
    chars = chars.slice(0, Math.max(0, chars.length - Math.max(1, Math.ceil(over / 4))));
    plain = enc.encode(JSON.stringify({ id, text: chars.join("") }));
  }
  const sealed = await encryptFrame(plain.buffer as ArrayBuffer, key, keyId, 0);
  return SEALED_CHAT_PREFIX + toB64(new Uint8Array(sealed));
}

export type OpenedChat =
  | { ok: true; text: string }
  | { ok: false; reason: "missing-key" | "invalid" };

/** Decrypts a sealed chat text. `missing-key` means the keyId is not installed (yet). */
export async function openChatText(
  id: string,
  sealed: string,
  keys: Map<number, CryptoKey>
): Promise<OpenedChat> {
  if (!sealed.startsWith(SEALED_CHAT_PREFIX)) return { ok: false, reason: "invalid" };
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = fromB64(sealed.slice(SEALED_CHAT_PREFIX.length));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (bytes.byteLength < FRAME_OVERHEAD) return { ok: false, reason: "invalid" };
  if (!keys.has(bytes[bytes.byteLength - 1])) return { ok: false, reason: "missing-key" };
  const plain = await decryptFrame(bytes.buffer, keys, 0);
  if (!plain) return { ok: false, reason: "invalid" };
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(plain));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { id?: unknown }).id === id &&
      typeof (parsed as { text?: unknown }).text === "string"
    ) {
      return { ok: true, text: (parsed as { text: string }).text };
    }
  } catch {
    // not JSON
  }
  return { ok: false, reason: "invalid" };
}

/** True when the SDP negotiates audio or video (false for a DataChannel-only offer). */
export function sdpHasMedia(sdp: string): boolean {
  return /^m=(audio|video) /m.test(sdp);
}
