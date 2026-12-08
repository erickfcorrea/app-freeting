/**
 * One RTCPeerConnection to Cloudflare Realtime via the api's /api/sfu/* routes.
 * Publishes mic + simulcast camera (+ screen), subscribes to every remote's audio
 * and to cameras at the layer chosen by `setLayers`. Every sender/receiver goes
 * through the E2eeSession's frame transform. No unit test (real WebRTC): Task 8.
 */
import type { MediaKind } from "./e2ee/frameCrypto";
import type { E2eeSession } from "./e2eeSession";
import { needsLegacyEncodedStreams } from "./e2eeSession";
import type { Rid } from "./layerPolicy";
import * as api from "./sfuApi";
import type { SfuAuth, SfuTrackName, SubscribeRemote } from "./sfuApi";
import { SubscriptionBook } from "./subscriptionBook";

export type SfuTracksMsg = { peerId: string; sessionId: string; tracks: { trackName: string }[] };

export const CAMERA_ENCODINGS: RTCRtpEncodingParameters[] = [
  { rid: "f", scaleResolutionDownBy: 1, maxBitrate: 1_200_000 },
  { rid: "h", scaleResolutionDownBy: 2, maxBitrate: 400_000 },
  { rid: "q", scaleResolutionDownBy: 4, maxBitrate: 150_000 },
];

const SUBSCRIBE_BATCH_MS = 150;
const TRACK_NAMES: readonly SfuTrackName[] = ["audio", "camera", "screen", "screen-audio"];

type Sub = { peerId: string; trackName: SfuTrackName; mid: string; rid?: Rid };

export type SfuTransportOptions = {
  roomCode: string;
  peerId: string;
  peerKey: string;
  iceServers: RTCIceServer[];
  e2ee: E2eeSession;
  onRemoteStream: (peerId: string, stream: MediaStream) => void;
  onRemoteGone: (peerId: string) => void;
};

function kindOf(name: SfuTrackName): MediaKind {
  return name === "audio" || name === "screen-audio" ? "audio" : "video";
}

export class SfuTransport {
  private readonly o: SfuTransportOptions;
  private readonly auth: SfuAuth;
  private readonly pc: RTCPeerConnection;
  private chain: Promise<unknown> = Promise.resolve();
  private stopped = false;
  /** Our published transceivers by track name. */
  private readonly pub = new Map<SfuTrackName, RTCRtpTransceiver>();
  /** Subscriptions by mid. */
  private readonly subs = new Map<string, Sub>();
  /** Live remotes, what they publish and the desired camera layer. */
  private readonly book = new SubscriptionBook();
  private readonly pending = new Map<string, SubscribeRemote>();
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly remoteMedia = new Map<string, Map<string, MediaStreamTrack>>(); // peerId -> mid -> track

  constructor(o: SfuTransportOptions) {
    this.o = o;
    this.auth = { roomCode: o.roomCode, peerId: o.peerId, peerKey: o.peerKey };
    const config: RTCConfiguration & { encodedInsertableStreams?: boolean } = {
      iceServers: o.iceServers,
      bundlePolicy: "max-bundle",
    };
    if (needsLegacyEncodedStreams()) config.encodedInsertableStreams = true;
    this.pc = new RTCPeerConnection(config);
    this.pc.ontrack = (ev) => this.handleTrack(ev);
  }

  /** Creates the SFU session and publishes the local mic/camera. Throws SfuApiError (e.g. 502 sfu_unavailable). */
  async start(local: MediaStream): Promise<void> {
    await this.serial(async () => {
      // Every start is a fresh RTCPeerConnection: never reuse a session left by a failed start.
      await api.createSession(this.auth, true);
      const add: [SfuTrackName, MediaStreamTrack][] = [];
      const audio = local.getAudioTracks()[0];
      const video = local.getVideoTracks()[0];
      if (audio) add.push(["audio", audio]);
      if (video) add.push(["camera", video]);
      await this.publishTracks(add);
    });
  }

  /** Swaps mic/camera tracks (device change, mute-by-replace). Publishes a kind that wasn't published yet. */
  async replaceLocal(local: MediaStream): Promise<void> {
    await this.serial(async () => {
      const add: [SfuTrackName, MediaStreamTrack][] = [];
      const pairs: [SfuTrackName, MediaStreamTrack | undefined][] = [
        ["audio", local.getAudioTracks()[0]],
        ["camera", local.getVideoTracks()[0]],
      ];
      for (const [name, track] of pairs) {
        const tr = this.pub.get(name);
        if (tr) await tr.sender.replaceTrack(track ?? null);
        else if (track) add.push([name, track]);
      }
      await this.publishTracks(add);
    });
  }

  /** Starts (stream) or stops (null) screen sharing, with its audio when present. */
  async setScreen(stream: MediaStream | null): Promise<void> {
    await this.serial(async () => {
      const names: SfuTrackName[] = ["screen", "screen-audio"];
      const mids: string[] = [];
      for (const name of names) {
        const tr = this.pub.get(name);
        if (!tr) continue;
        if (tr.mid) mids.push(tr.mid);
        tr.stop();
        this.pub.delete(name);
      }
      if (mids.length) await api.closeTracks(this.auth, mids).catch(() => {});
      if (!stream) return;
      const add: [SfuTrackName, MediaStreamTrack][] = [];
      const video = stream.getVideoTracks()[0];
      const audio = stream.getAudioTracks()[0];
      if (video) add.push(["screen", video]);
      if (audio) add.push(["screen-audio", audio]);
      await this.publishTracks(add);
    });
  }

  /** Handle hub SFU_TRACKS (full current list of one publisher). */
  async onRemoteTracks(msg: SfuTracksMsg): Promise<void> {
    if (msg.peerId === this.o.peerId) return;
    const names = new Set(msg.tracks.map((t) => t.trackName).filter((n): n is SfuTrackName => TRACK_NAMES.includes(n as SfuTrackName)));
    this.book.setPublished(msg.peerId, names);
    const gone = [...this.subs.values()].filter((s) => s.peerId === msg.peerId && !names.has(s.trackName));
    await this.dropSubs(gone);
    for (const name of names) this.want(msg.peerId, name);
  }

  /** Handle hub SFU_TRACKS_REMOVED: close our subscriptions to that peer and report it gone. */
  async onRemoteTracksRemoved(msg: { peerId: string }): Promise<void> {
    this.book.removePeer(msg.peerId);
    for (const [k, r] of this.pending) if (r.peerId === msg.peerId) this.pending.delete(k);
    await this.dropSubs([...this.subs.values()].filter((s) => s.peerId === msg.peerId), false);
    this.remoteMedia.delete(msg.peerId);
    this.o.onRemoteGone(msg.peerId);
  }

  /** Camera layer per remote; `null` closes that peer's camera subscription (audio stays). */
  async setLayers(byPeer: Record<string, Rid | null>): Promise<void> {
    const changes: Promise<unknown>[] = [];
    for (const [peerId, rid] of Object.entries(byPeer)) {
      this.book.setLayer(peerId, rid);
      const cam = [...this.subs.values()].find((s) => s.peerId === peerId && s.trackName === "camera");
      if (rid === null) {
        this.pending.delete(`${peerId}/camera`);
        if (cam) changes.push(this.dropSubs([cam]));
      } else if (cam) {
        if (cam.rid !== rid) {
          cam.rid = rid;
          changes.push(this.serial(() => api.setLayer(this.auth, cam.mid, rid)).catch(() => {}));
        }
      } else if (this.book.publishes(peerId, "camera")) {
        this.want(peerId, "camera");
      }
    }
    await Promise.all(changes);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.batchTimer = null;
    this.pending.clear();
    this.subs.clear();
    this.remoteMedia.clear();
    this.book.clear();
    this.pc.close();
  }

  // ---- internals ----

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(() => {
      if (this.stopped) throw new Error("sfu transport stopped");
      return fn();
    });
    this.chain = run.catch(() => {});
    return run;
  }

  private async publishTracks(add: [SfuTrackName, MediaStreamTrack][]): Promise<void> {
    if (!add.length) return;
    const fresh: [SfuTrackName, RTCRtpTransceiver][] = [];
    for (const [name, track] of add) {
      const init: RTCRtpTransceiverInit = { direction: "sendonly" };
      if (name === "camera") init.sendEncodings = CAMERA_ENCODINGS.map((e) => ({ ...e }));
      const tr = this.pc.addTransceiver(track, init);
      if (kindOf(name) === "video") preferVp8(tr);
      this.o.e2ee.attachSender(tr.sender, kindOf(name));
      this.pub.set(name, tr);
      fresh.push([name, tr]);
    }
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    const tracks = fresh.map(([trackName, tr]) => ({ mid: tr.mid ?? "", trackName }));
    const { answer } = await api.publish(this.auth, { type: "offer", sdp: this.pc.localDescription?.sdp ?? offer.sdp ?? "" }, tracks);
    await this.pc.setRemoteDescription(answer);
  }

  private want(peerId: string, trackName: SfuTrackName): void {
    if (this.stopped) return;
    const has = [...this.subs.values()].some((s) => s.peerId === peerId && s.trackName === trackName);
    if (has) return;
    const remote: SubscribeRemote = { peerId, trackName };
    if (trackName === "camera") {
      const rid = this.book.cameraRid(peerId);
      if (rid === null) return;
      remote.rid = rid;
    }
    this.pending.set(`${peerId}/${trackName}`, remote);
    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => {
        this.batchTimer = null;
        void this.serial(() => this.flush()).catch(() => {});
      }, SUBSCRIBE_BATCH_MS);
    }
  }

  private async flush(): Promise<void> {
    const remotes = [...this.pending.values()].slice(0, 64);
    for (const r of remotes) this.pending.delete(`${r.peerId}/${r.trackName}`);
    if (this.pending.size && !this.batchTimer) {
      this.batchTimer = setTimeout(() => {
        this.batchTimer = null;
        void this.serial(() => this.flush()).catch(() => {});
      }, SUBSCRIBE_BATCH_MS);
    }
    if (!remotes.length) return;
    const res = await api.subscribe(this.auth, remotes);
    // The peer may have left, unpublished, or gone off-page while this was in flight.
    const { keep, close } = this.book.reconcile(res.tracks);
    for (const t of keep) {
      const rid = remotes.find((r) => r.peerId === t.peerId && r.trackName === t.trackName)?.rid;
      this.subs.set(t.mid, { peerId: t.peerId, trackName: t.trackName, mid: t.mid, rid });
    }
    if (close.length) await api.closeTracks(this.auth, close).catch(() => {});
    if (!res.offer) return;
    await this.pc.setRemoteDescription(res.offer);
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await api.renegotiate(this.auth, { type: "answer", sdp: this.pc.localDescription?.sdp ?? answer.sdp ?? "" });
  }

  private handleTrack(ev: RTCTrackEvent): void {
    const mid = ev.transceiver.mid;
    const sub = mid ? this.subs.get(mid) : undefined;
    if (!sub || !mid || !this.book.isWanted(sub.peerId, sub.trackName)) return;
    this.o.e2ee.attachReceiver(ev.receiver, kindOf(sub.trackName));
    let media = this.remoteMedia.get(sub.peerId);
    if (!media) {
      media = new Map();
      this.remoteMedia.set(sub.peerId, media);
    }
    media.set(mid, ev.track);
    this.emitStream(sub.peerId);
  }

  private emitStream(peerId: string): void {
    const media = this.remoteMedia.get(peerId);
    if (!media) return;
    this.o.onRemoteStream(peerId, new MediaStream([...media.values()]));
  }

  /** Closes subscriptions at the SFU and drops their tracks from the peer's stream. */
  private async dropSubs(subs: Sub[], emit = true): Promise<void> {
    if (!subs.length) return;
    const peers = new Set<string>();
    for (const s of subs) {
      this.subs.delete(s.mid);
      if (this.remoteMedia.get(s.peerId)?.delete(s.mid)) peers.add(s.peerId);
    }
    if (emit) for (const p of peers) this.emitStream(p);
    await this.serial(() => api.closeTracks(this.auth, subs.map((s) => s.mid))).catch(() => {});
  }
}

function preferVp8(tr: RTCRtpTransceiver): void {
  // setCodecPreferences is validated against receiver capabilities. VP8 matters:
  // frameCrypto's clear-header sizes assume VP8 payloads.
  if (typeof tr.setCodecPreferences !== "function" || typeof RTCRtpReceiver.getCapabilities !== "function") return;
  const codecs = RTCRtpReceiver.getCapabilities("video")?.codecs ?? [];
  const vp8 = codecs.filter((c) => c.mimeType.toLowerCase() === "video/vp8");
  if (!vp8.length) return;
  const rest = codecs.filter((c) => /\/(rtx|red|ulpfec)$/i.test(c.mimeType));
  try {
    tr.setCodecPreferences([...vp8, ...rest]);
  } catch {
    // keep browser defaults
  }
}
