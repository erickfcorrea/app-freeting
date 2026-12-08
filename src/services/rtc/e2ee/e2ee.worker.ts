/// <reference lib="webworker" />
/**
 * E2EE module worker. Instantiate with
 *   new Worker(new URL("./e2ee.worker.ts", import.meta.url), { type: "module" })
 * All crypto lives in ./frameCrypto (unit-tested); this file only wires streams.
 */
import { decryptFrame, encryptFrame, unencryptedBytes, type MediaKind } from "./frameCrypto";

type Side = "send" | "receive";
type EncodedFrame = { data: ArrayBuffer; type?: string };
type WorkerMessage =
  | { op: "setKey"; keyId: number; raw: ArrayBuffer | ArrayBufferView | CryptoKey }
  | { op: "dropKey"; keyId: number }
  | { op: "stream"; side: Side; kind: MediaKind; readable: ReadableStream<EncodedFrame>; writable: WritableStream<EncodedFrame> };

const MAX_KEYS = 3; // current + up to two newer keys during back-to-back rotations
const keys = new Map<number, CryptoKey>(); // insertion order = age
let currentKeyId: number | null = null;

const scope = self as unknown as DedicatedWorkerGlobalScope;

async function setKey(keyId: number, raw: ArrayBuffer | ArrayBufferView | CryptoKey): Promise<void> {
  const key = raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)
    ? await crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"])
    : raw;
  keys.delete(keyId);
  keys.set(keyId, key);
  currentKeyId = keyId;
  while (keys.size > MAX_KEYS) {
    const oldest = keys.keys().next().value as number;
    keys.delete(oldest);
  }
}

function dropKey(keyId: number): void {
  keys.delete(keyId);
  if (currentKeyId === keyId) {
    const remaining = [...keys.keys()];
    currentKeyId = remaining.length ? remaining[remaining.length - 1] : null;
  }
}

function pipe(side: Side, kind: MediaKind, readable: ReadableStream<EncodedFrame>, writable: WritableStream<EncodedFrame>): void {
  const transform = new TransformStream<EncodedFrame, EncodedFrame>({
    async transform(frame, controller) {
      const clear = unencryptedBytes(kind, kind === "video" && frame.type === "key");
      if (side === "send") {
        if (currentKeyId === null) return; // never send media in the clear
        const key = keys.get(currentKeyId);
        if (!key) return;
        frame.data = await encryptFrame(frame.data, key, currentKeyId, clear);
        controller.enqueue(frame);
      } else {
        const plain = await decryptFrame(frame.data, keys, clear);
        if (!plain) return; // drop frames that fail to decrypt
        frame.data = plain;
        controller.enqueue(frame);
      }
    },
  });
  readable.pipeThrough(transform).pipeTo(writable).catch(() => {});
}

// Serialize key ops so an async import can't reorder setKey/dropKey.
let keyOps: Promise<void> = Promise.resolve();

scope.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const msg = event.data;
  if (msg.op === "setKey") keyOps = keyOps.then(() => setKey(msg.keyId, msg.raw)).catch(() => {});
  else if (msg.op === "dropKey") keyOps = keyOps.then(() => dropKey(msg.keyId));
  else if (msg.op === "stream") pipe(msg.side, msg.kind, msg.readable, msg.writable);
};

type RtcTransformEvent = Event & {
  transformer: {
    options: { side: Side; kind: MediaKind };
    readable: ReadableStream<EncodedFrame>;
    writable: WritableStream<EncodedFrame>;
  };
};

scope.addEventListener("rtctransform", (event) => {
  const { transformer } = event as RtcTransformEvent;
  pipe(transformer.options.side, transformer.options.kind, transformer.readable, transformer.writable);
});
