import { getApiEndpoint } from "@/config/apiClient";

export const AVATAR_COLORS = [
  "#059669",
  "#b45309",
  "#0f766e",
  "#be123c",
  "#0369a1",
  "#334155",
];

export const MAX_SHARED_FILE_BYTES = 25 * 1024 * 1024; // 25 MB limite seguro P2P
export const FILE_CHUNK_RAW_BYTES = 12 * 1024; // 12 KB binários (~16 KB base64 por pacote DataChannel)
export const FILE_CHUNK_MAX_B64_CHARS = Math.ceil(FILE_CHUNK_RAW_BYTES / 3) * 4; // teto por pacote
export const MAX_INCOMING_FILES_TOTAL = 6; // transferências simultâneas em recepção
export const MAX_INCOMING_FILES_PER_SENDER = 2;
export const INCOMING_FILE_STALE_MS = 120_000; // descarta montagens abandonadas

export function buildFallbackIceServers(): RTCIceServer[] {
  return [
    { urls: "stun:stun.cloudflare.com:3478" },
    {
      urls: [
        "turn:openrelay.metered.ca:80",
        "turn:openrelay.metered.ca:443",
        "turn:openrelay.metered.ca:443?transport=tcp",
      ],
      username: "openrelayproject",
      credential: "openrelayproject",
    },
  ];
}

let cachedDynamicIce: { servers: RTCIceServer[]; expiresAtMs: number } | null =
  null;

export async function fetchDynamicIceServers(): Promise<RTCIceServer[]> {
  if (cachedDynamicIce && Date.now() < cachedDynamicIce.expiresAtMs) {
    return cachedDynamicIce.servers;
  }
  try {
    const res = await fetch(getApiEndpoint("/api/rtc/ice"), {
      method: "GET",
      cache: "no-store",
    });
    if (res.ok) {
      const data = (await res.json()) as {
        ok?: boolean;
        iceServers?: RTCIceServer[];
        ttlSeconds?: number;
      };
      if (
        data.ok &&
        Array.isArray(data.iceServers) &&
        data.iceServers.length > 0
      ) {
        const ttlMs = Math.max(60, (data.ttlSeconds || 3600) - 300) * 1000;
        cachedDynamicIce = {
          servers: data.iceServers,
          expiresAtMs: Date.now() + ttlMs,
        };
        return data.iceServers;
      }
    }
  } catch {
    // Fallback local
  }
  return buildFallbackIceServers();
}

export function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export interface IncomingFileAssembly {
  id: string;
  senderId: string;
  senderName: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  totalChunks: number;
  receivedChunks: Map<number, Uint8Array>;
  receivedBytes: number;
  startedAtMs: number;
  timestamp: string;
}
