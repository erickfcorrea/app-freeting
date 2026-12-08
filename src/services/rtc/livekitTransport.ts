/**
 * Large-room media through LiveKit Cloud, end-to-end encrypted with the room key
 * that E2eeSession distributes over the hub. Order in `start`: token → wait for
 * the first room key → connect → setE2EEEnabled(true) → publish, so no media
 * leaves this browser before a key is installed.
 *
 * Keys: E2eeSession keyIds (0..255) map to LiveKit key-ring indexes `keyId % 16`.
 * A receive key is installed without moving the sender; the sender moves only on
 * `setSendKey` (1.5 s later on rotations), so peers can still decrypt frames sent
 * under the previous index while everyone switches.
 */
import {
  BaseKeyProvider,
  KeyProviderEvent,
  Room,
  RoomEvent,
  Track,
  VideoQuality,
  createKeyMaterialFromBuffer,
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from "livekit-client";
import type { LargeRoomTransport, LivekitTransportOptions } from "./largeRoomTransport";
import type { Layer } from "./layerPolicy";
import { LivekitStartError, fetchLivekitToken } from "./livekitApi";

/** LiveKit's quality for a layer (the server may still go lower when bandwidth is short). */
export function videoQualityFor(layer: Layer): VideoQuality {
  if (layer === "high") return VideoQuality.HIGH;
  if (layer === "medium") return VideoQuality.MEDIUM;
  return VideoQuality.LOW;
}

/** The part of a remote video publication the layer logic touches. */
export type VideoPubLike = { setSubscribed(on: boolean): void; setVideoQuality(q: VideoQuality): void };

/** Layer for a peer `setLayers` has not named yet: cheap until the coordinator decides. */
export const DEFAULT_LAYER: Layer = "low";

/**
 * Remote streams by peer and the last layer map. Pure bookkeeping (tested without
 * LiveKit): the transport feeds it room events.
 * - A video publication gets the stored layer when it is published or subscribed,
 *   so tracks arriving after `setLayers` still follow it.
 * - A peer is "gone" only when it disconnects or unpublishes everything; our own
 *   `setSubscribed(false)` (off-page tile) only removes its video from the stream.
 */
export class RemoteMedia {
  private layers = new Map<string, Layer | null>();
  private readonly tracks = new Map<string, Map<string, MediaStreamTrack>>();

  constructor(
    private readonly onStream: (peerId: string, stream: MediaStream) => void,
    private readonly onGone: (peerId: string) => void
  ) {}

  applyLayer(peerId: string, pub: VideoPubLike): void {
    const layer = this.layers.has(peerId) ? this.layers.get(peerId)! : DEFAULT_LAYER;
    if (layer === null) {
      pub.setSubscribed(false);
      return;
    }
    pub.setSubscribed(true);
    pub.setVideoQuality(videoQualityFor(layer));
  }

  setLayers(layers: Map<string, Layer | null>, videoPubs: Iterable<[peerId: string, pub: VideoPubLike]>): void {
    this.layers = new Map(layers);
    for (const [peerId, pub] of videoPubs) this.applyLayer(peerId, pub);
  }

  subscribed(peerId: string, trackId: string, track: MediaStreamTrack): void {
    const t = this.tracks.get(peerId) ?? new Map<string, MediaStreamTrack>();
    t.set(trackId, track);
    this.tracks.set(peerId, t);
    this.onStream(peerId, new MediaStream([...t.values()]));
  }

  unsubscribed(peerId: string, trackId: string): void {
    const t = this.tracks.get(peerId);
    if (!t || !t.delete(trackId)) return;
    if (t.size > 0) this.onStream(peerId, new MediaStream([...t.values()]));
  }

  /** The peer unpublished a track; gone when it publishes nothing any more. */
  unpublished(peerId: string, remainingPublications: number): void {
    if (remainingPublications === 0) this.gone(peerId);
  }

  gone(peerId: string): void {
    if (this.tracks.delete(peerId)) this.onGone(peerId);
  }

  clear(): void {
    this.tracks.clear();
  }
}

export const KEY_RING_SIZE = 16;
/** How long `start` waits for the room key before giving up (E2EE failure, not unavailability). */
export const FIRST_KEY_TIMEOUT_MS = 20_000;

type KeyInfo = ReturnType<BaseKeyProvider["getKeys"]>[number];

/** Shared-key provider with explicit key indexes and receive-only installs. */
export class RoomKeyProvider extends BaseKeyProvider {
  /** Keys installed for receiving only, by index; reposted when the worker (re)starts. */
  private readonly receiveOnly = new Map<number, KeyInfo>();
  private chain: Promise<void> = Promise.resolve();

  constructor() {
    super({ sharedKey: true, ratchetWindowSize: 0, failureTolerance: -1, keyringSize: KEY_RING_SIZE });
  }

  /** Installs `raw` at index `keyId % 16`; `makeCurrent` also moves the sender to it. Calls run in order. */
  install(raw: ArrayBuffer, keyId: number, makeCurrent: boolean): Promise<void> {
    const index = keyId % KEY_RING_SIZE;
    const run = this.chain.then(async () => {
      const key = await createKeyMaterialFromBuffer(raw);
      if (makeCurrent) {
        this.receiveOnly.delete(index);
        this.onSetEncryptionKey(key, undefined, index);
        return;
      }
      const info: KeyInfo = { key, participantIdentity: undefined, keyIndex: index };
      this.receiveOnly.set(index, info);
      this.emit(KeyProviderEvent.SetKey, info, false);
    });
    this.chain = run.catch(() => {});
    return run;
  }

  override getKeys(): KeyInfo[] {
    const base = super.getKeys().filter((k) => !this.receiveOnly.has(k.keyIndex ?? 0));
    return [...base, ...this.receiveOnly.values()];
  }
}

export class LivekitTransport implements LargeRoomTransport {
  private readonly o: LivekitTransportOptions;
  private readonly keyProvider = new RoomKeyProvider();
  private worker: Worker | null = null;
  private room: Room | null = null;
  private stopped = false;
  private started = false;
  private firstKey!: () => void;
  private readonly keyReady = new Promise<void>((resolve) => (this.firstKey = resolve));
  private readonly pubs: { audio: LocalTrackPublication | null; video: LocalTrackPublication | null } = {
    audio: null,
    video: null,
  };
  private readonly remote: RemoteMedia;
  private localChain: Promise<void> = Promise.resolve();

  constructor(o: LivekitTransportOptions) {
    this.o = o;
    this.remote = new RemoteMedia(o.onRemoteStream, o.onRemoteGone);
  }

  setReceiveKey(keyId: number, _key: CryptoKey, raw: ArrayBuffer): void {
    void this.keyProvider.install(raw, keyId, false).catch(() => {});
  }

  setSendKey(keyId: number, _key: CryptoKey, raw: ArrayBuffer): void {
    void this.keyProvider
      .install(raw, keyId, true)
      .then(() => this.firstKey())
      .catch(() => {});
  }

  async start(local: MediaStream): Promise<void> {
    const { url, token } = await fetchLivekitToken(this.o);
    this.assertLive();

    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new LivekitStartError("other", "e2ee: no room key")), FIRST_KEY_TIMEOUT_MS);
    });
    try {
      await Promise.race([this.keyReady, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    this.assertLive();

    let room: Room;
    try {
      this.worker = new Worker(new URL("livekit-client/e2ee-worker", import.meta.url), { type: "module" });
      room = new Room({
        adaptiveStream: false,
        dynacast: true,
        encryption: { keyProvider: this.keyProvider, worker: this.worker },
      });
    } catch {
      throw new LivekitStartError("other", "e2ee: setup");
    }
    this.room = room;
    this.wire(room);

    try {
      await room.connect(url, token, { autoSubscribe: true });
    } catch {
      throw new LivekitStartError("unavailable", "livekit connect");
    }
    this.assertLive();

    try {
      await room.setE2EEEnabled(true);
    } catch {
      throw new LivekitStartError("other", "e2ee: enable");
    }
    this.assertLive();

    try {
      await this.syncLocal(local);
    } catch {
      throw new LivekitStartError("other", "livekit publish");
    }
    this.started = true;
  }

  private assertLive(): void {
    if (this.stopped) throw new LivekitStartError("other", "stopped");
  }

  private wire(room: Room): void {
    const trackId = (track: RemoteTrack) => track.sid ?? track.mediaStreamTrack.id;
    room
      .on(RoomEvent.TrackPublished, (pub: RemoteTrackPublication, p: RemoteParticipant) => {
        if (pub.kind === Track.Kind.Video) this.remote.applyLayer(p.identity, pub);
      })
      .on(RoomEvent.TrackSubscribed, (track: RemoteTrack, pub: RemoteTrackPublication, p: RemoteParticipant) => {
        if (track.kind !== Track.Kind.Audio && track.kind !== Track.Kind.Video) return;
        this.remote.subscribed(p.identity, trackId(track), track.mediaStreamTrack);
        if (track.kind === Track.Kind.Video) this.remote.applyLayer(p.identity, pub);
      })
      .on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, _pub: RemoteTrackPublication, p: RemoteParticipant) => {
        this.remote.unsubscribed(p.identity, trackId(track));
      })
      .on(RoomEvent.TrackUnpublished, (pub: RemoteTrackPublication, p: RemoteParticipant) => {
        // Whether the map still holds `pub` at this point is an SDK detail: never count it.
        const remaining = [...p.trackPublications.keys()].filter((sid) => sid !== pub.trackSid).length;
        this.remote.unpublished(p.identity, remaining);
      })
      .on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => this.remote.gone(p.identity))
      .on(RoomEvent.Disconnected, () => {
        if (this.stopped || !this.started) return;
        this.o.onDropped();
      });
  }

  replaceLocal(local: MediaStream): Promise<void> {
    if (!this.started || this.stopped) return Promise.resolve();
    return this.syncLocal(local);
  }

  /** Publishes, swaps or unpublishes the mic and the camera/screen video so they match `local`. */
  private syncLocal(local: MediaStream): Promise<void> {
    const run = this.localChain.then(async () => {
      const room = this.room;
      if (!room || this.stopped) return;
      const wanted = { audio: local.getAudioTracks()[0] ?? null, video: local.getVideoTracks()[0] ?? null };
      for (const kind of ["audio", "video"] as const) {
        const pub = this.pubs[kind];
        const next = wanted[kind];
        if (pub?.track && next) {
          if (pub.track.mediaStreamTrack !== next) await pub.track.replaceTrack(next, true);
        } else if (pub?.track && !next) {
          await room.localParticipant.unpublishTrack(pub.track, false);
          this.pubs[kind] = null;
        } else if (!pub && next) {
          this.pubs[kind] = await room.localParticipant.publishTrack(
            next,
            kind === "audio"
              ? { source: Track.Source.Microphone }
              : { source: Track.Source.Camera, simulcast: true }
          );
        }
      }
    });
    this.localChain = run.catch(() => {});
    return run;
  }

  setLayers(layers: Map<string, Layer | null>): void {
    const pubs: [string, RemoteTrackPublication][] = [];
    for (const p of this.room?.remoteParticipants.values() ?? []) {
      for (const pub of p.videoTrackPublications.values()) pubs.push([p.identity, pub]);
    }
    this.remote.setLayers(layers, pubs);
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    const room = this.room;
    this.room = null;
    this.remote.clear();
    try {
      // The local tracks belong to the engine (P2P keeps using them): never stop them here.
      if (room) await room.disconnect(false);
    } finally {
      this.worker?.terminate();
      this.worker = null;
    }
  }
}
