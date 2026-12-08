/**
 * Pure bookkeeping for SfuTransport: which remote tracks are still wanted.
 * Used to drop subscriptions that finished after the peer left, the track was
 * unpublished, or the camera layer became null while the subscribe was in flight.
 */
import type { Rid } from "./layerPolicy";
import type { SfuTrackName } from "./sfuApi";

export type SubResult = { peerId: string; trackName: SfuTrackName; mid: string };

export class SubscriptionBook {
  /** What each live remote publishes. A peer missing here is gone. */
  private readonly published = new Map<string, Set<SfuTrackName>>();
  /** Camera layer per remote; null = off-page. Missing = default. */
  private readonly layers = new Map<string, Rid | null>();

  setPublished(peerId: string, names: Set<SfuTrackName>): void {
    this.published.set(peerId, names);
  }

  removePeer(peerId: string): void {
    this.published.delete(peerId);
    this.layers.delete(peerId);
  }

  /** Forgets everything (transport stopped). */
  clear(): void {
    this.published.clear();
    this.layers.clear();
  }

  publishes(peerId: string, trackName: SfuTrackName): boolean {
    return this.published.get(peerId)?.has(trackName) ?? false;
  }

  setLayer(peerId: string, rid: Rid | null): void {
    this.layers.set(peerId, rid);
  }

  /** Desired camera rid, `null` when off-page. */
  cameraRid(peerId: string, fallback: Rid = "h"): Rid | null {
    return this.layers.has(peerId) ? (this.layers.get(peerId) ?? null) : fallback;
  }

  /** Is this subscription still wanted right now? */
  isWanted(peerId: string, trackName: SfuTrackName): boolean {
    if (!this.publishes(peerId, trackName)) return false;
    return trackName !== "camera" || this.cameraRid(peerId) !== null;
  }

  /** Splits subscribe results into ones to keep and mids to close at the SFU. */
  reconcile(results: SubResult[]): { keep: SubResult[]; close: string[] } {
    const keep: SubResult[] = [];
    const close: string[] = [];
    for (const r of results) {
      if (this.isWanted(r.peerId, r.trackName)) keep.push(r);
      else close.push(r.mid);
    }
    return { keep, close };
  }
}
