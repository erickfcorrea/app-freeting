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
  private readonly remote = new Map<string, Map<string, MediaStreamTrack>>();
  private localChain: Promise<void> = Promise.resolve();

  constructor(o: LivekitTransportOptions) {
    this.o = o;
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
    room
      .on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _pub: RemoteTrackPublication, p: RemoteParticipant) => {
        if (track.kind !== Track.Kind.Audio && track.kind !== Track.Kind.Video) return;
        const tracks = this.remote.get(p.identity) ?? new Map<string, MediaStreamTrack>();
        tracks.set(track.sid ?? track.mediaStreamTrack.id, track.mediaStreamTrack);
        this.remote.set(p.identity, tracks);
        this.emitRemote(p.identity);
      })
      .on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, _pub: RemoteTrackPublication, p: RemoteParticipant) => {
        const tracks = this.remote.get(p.identity);
        if (!tracks) return;
        tracks.delete(track.sid ?? track.mediaStreamTrack.id);
        this.emitRemote(p.identity);
      })
      .on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => {
        if (this.remote.delete(p.identity)) this.o.onRemoteGone(p.identity);
      })
      .on(RoomEvent.Disconnected, () => {
        if (this.stopped || !this.started) return;
        this.o.onDropped();
      });
  }

  private emitRemote(peerId: string): void {
    const tracks = this.remote.get(peerId);
    if (!tracks || tracks.size === 0) {
      this.remote.delete(peerId);
      this.o.onRemoteGone(peerId);
      return;
    }
    this.o.onRemoteStream(peerId, new MediaStream([...tracks.values()]));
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
    const room = this.room;
    if (!room) return;
    for (const p of room.remoteParticipants.values()) {
      if (!layers.has(p.identity)) continue;
      const layer = layers.get(p.identity) ?? null;
      for (const pub of p.videoTrackPublications.values()) {
        if (layer === null) {
          pub.setSubscribed(false);
          continue;
        }
        pub.setSubscribed(true);
        pub.setVideoQuality(videoQualityFor(layer));
      }
    }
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
