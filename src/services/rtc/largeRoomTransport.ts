/**
 * The large-room transport contract the coordinator uses, plus a lazy loader so
 * livekit-client is only downloaded when a room actually moves to LiveKit.
 * This file must not import livekit-client.
 */
import type { KeySink } from "./e2eeSession";
import type { Layer } from "./layerPolicy";
import { LivekitStartError, type LivekitAuth } from "./livekitApi";

/** What the coordinator needs from a large-room transport (a fake in tests). */
export interface LargeRoomTransport extends KeySink {
  /** Rejects with a LivekitStartError. */
  start(local: MediaStream): Promise<void>;
  stop(): Promise<void>;
  replaceLocal(local: MediaStream): Promise<void>;
  /** Per remote peer: wanted camera/screen layer, or `null` to stop receiving its video. */
  setLayers(layers: Map<string, Layer | null>): void;
}

export type LivekitTransportOptions = LivekitAuth & {
  onRemoteStream: (peerId: string, stream: MediaStream) => void;
  onRemoteGone: (peerId: string) => void;
  /** LiveKit dropped us after a successful start (refused, out of the free plan, outage). */
  onDropped: () => void;
};

/**
 * Loads livekit-client only when a room actually moves to LiveKit (it is large and
 * P2P calls never need it). Calls made before the module loads run in order after it.
 */
export function createLazyLivekitTransport(
  o: LivekitTransportOptions,
  load: () => Promise<{ LivekitTransport: new (o: LivekitTransportOptions) => LargeRoomTransport }> = () =>
    import("./livekitTransport")
): LargeRoomTransport {
  const ready = load().then((m) => new m.LivekitTransport(o));
  const later = (fn: (t: LargeRoomTransport) => unknown) => void ready.then(fn).catch(() => {});
  return {
    start: (local) =>
      ready.then(
        (t) => t.start(local),
        () => {
          throw new LivekitStartError("other", "livekit module failed to load");
        }
      ),
    stop: () => ready.then((t) => t.stop()).catch(() => {}),
    replaceLocal: (local) => ready.then((t) => t.replaceLocal(local)),
    setLayers: (layers) => later((t) => t.setLayers(layers)),
    setReceiveKey: (id, key, raw) => later((t) => t.setReceiveKey(id, key, raw)),
    setSendKey: (id, key, raw) => later((t) => t.setSendKey(id, key, raw)),
  };
}
