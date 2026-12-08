/** Thin client for the api's /api/livekit/* routes (Task 1 wire format). */
import { getApiEndpoint } from "@/config/apiClient";

export type LivekitAuth = { roomCode: string; peerId: string; peerKey: string };

/**
 * Why a large-room start failed:
 * - `unavailable`: LiveKit refused or cannot be reached (token 503 `livekit_unavailable`,
 *   a LiveKit connection error, or the LiveKit room dropped us). The call goes back to P2P.
 * - `other`: anything else (api 403/429/network, E2EE setup, publish). Retried once, then fatal.
 */
export type LivekitFailure = "unavailable" | "other";

export class LivekitStartError extends Error {
  constructor(readonly failure: LivekitFailure, message: string) {
    super(message);
    this.name = "LivekitStartError";
  }
}

async function post(path: string, auth: LivekitAuth): Promise<Response> {
  return fetch(getApiEndpoint(path), {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-peer-key": auth.peerKey },
    body: JSON.stringify({ roomCode: auth.roomCode, peerId: auth.peerId }),
  });
}

async function errorCode(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    return typeof data.error === "string" ? data.error : "unknown";
  } catch {
    return "unknown";
  }
}

/** `{ url, token }` for this peer; rejects with a LivekitStartError. */
export async function fetchLivekitToken(auth: LivekitAuth): Promise<{ url: string; token: string }> {
  let res: Response;
  try {
    res = await post("/api/livekit/token", auth);
  } catch {
    throw new LivekitStartError("other", "livekit token: network");
  }
  if (!res.ok) {
    const code = await errorCode(res);
    throw new LivekitStartError(
      res.status === 503 && code === "livekit_unavailable" ? "unavailable" : "other",
      `livekit token ${res.status} ${code}`
    );
  }
  const data = (await res.json().catch(() => null)) as { url?: unknown; token?: unknown } | null;
  if (!data || typeof data.url !== "string" || typeof data.token !== "string") {
    throw new LivekitStartError("other", "livekit token: bad body");
  }
  return { url: data.url, token: data.token };
}

/**
 * Tells the api LiveKit refused this room; the hub answers with TRANSPORT_MODE
 * p2p/unavailable. Resolves true on 2xx, false otherwise. Never throws.
 */
export async function reportLivekitUnavailable(auth: LivekitAuth): Promise<boolean> {
  try {
    return (await post("/api/livekit/unavailable", auth)).ok;
  } catch {
    return false;
  }
}
