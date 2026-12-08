/** Thin client for the api's /api/sfu/* routes (see Task 3 wire format). */
import { getApiEndpoint } from "@/config/apiClient";
import type { Rid } from "./layerPolicy";

export type SfuAuth = { roomCode: string; peerId: string; peerKey: string };
export type SfuTrackName = "audio" | "camera" | "screen" | "screen-audio";
export type SessionDescriptionLike = { type: "offer" | "answer"; sdp: string };

export class SfuApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`sfu ${status} ${code}`);
    this.name = "SfuApiError";
  }
}

async function post<T>(path: string, auth: SfuAuth, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(getApiEndpoint(path), {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-peer-key": auth.peerKey },
    body: JSON.stringify({ roomCode: auth.roomCode, peerId: auth.peerId, ...body }),
  });
  if (!res.ok) {
    let code = "unknown";
    try {
      const data = (await res.json()) as { error?: unknown };
      if (typeof data.error === "string") code = data.error;
    } catch {
      // body not JSON
    }
    throw new SfuApiError(res.status, code);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** `reset`: the hub drops any session we had (a new RTCPeerConnection cannot reuse it). */
export function createSession(auth: SfuAuth, reset = false): Promise<{ sessionId: string }> {
  return post("/api/sfu/session", auth, reset ? { reset: true } : {});
}

export function publish(
  auth: SfuAuth,
  offer: SessionDescriptionLike,
  tracks: { mid: string; trackName: SfuTrackName }[],
): Promise<{ answer: SessionDescriptionLike }> {
  return post("/api/sfu/publish", auth, { offer, tracks });
}

export type SubscribeRemote = { peerId: string; trackName: SfuTrackName; rid?: Rid };

/** No `offer` when every pair was already subscribed (existing mids are returned). */
export function subscribe(
  auth: SfuAuth,
  remotes: SubscribeRemote[],
): Promise<{ offer?: SessionDescriptionLike; tracks: { peerId: string; trackName: SfuTrackName; mid: string }[] }> {
  return post("/api/sfu/subscribe", auth, { remotes });
}

export function renegotiate(auth: SfuAuth, answer: SessionDescriptionLike): Promise<void> {
  return post("/api/sfu/renegotiate", auth, { answer });
}

export function setLayer(auth: SfuAuth, mid: string, rid: Rid): Promise<void> {
  return post("/api/sfu/layer", auth, { mid, rid });
}

export function closeTracks(auth: SfuAuth, mids: string[]): Promise<void> {
  return post("/api/sfu/close", auth, { mids });
}
