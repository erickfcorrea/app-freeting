/**
 * Configuração centralizada de comunicação com o backend independente `api-freeting`,
 * incluindo identidade anônima local (`ownerHash` — LGPD Art. 6º, III) e cofre de
 * tokens criptográficos de Organizador (`hostToken` HMAC-SHA256).
 */

const DEFAULT_LOCAL_API = "http://localhost:4000";
const DEFAULT_PRODUCTION_API = "https://api-freeting.onrender.com";

const OWNER_HASH_STORAGE_KEY = "freeting_owner_hash_v1";
const HOST_TOKENS_STORAGE_KEY = "freeting_host_tokens_v1";

export function getApiBaseUrl(): string {
  const configured = (process.env.NEXT_PUBLIC_API_URL || "").trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }

  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return DEFAULT_LOCAL_API;
    }
    return DEFAULT_PRODUCTION_API;
  }

  if (process.env.NODE_ENV === "development") {
    return DEFAULT_LOCAL_API;
  }

  return DEFAULT_PRODUCTION_API;
}

export function getApiEndpoint(pathname: string): string {
  const base = getApiBaseUrl();
  const cleanPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${base}${cleanPath}`;
}

export function getSignalingWebSocketUrl(): string {
  const base = getApiBaseUrl();
  if (base.startsWith("https://")) {
    return `wss://${base.slice("https://".length)}/ws`;
  }
  if (base.startsWith("http://")) {
    return `ws://${base.slice("http://".length)}/ws`;
  }
  return `ws://localhost:4000/ws`;
}

/**
 * Gera e persiste uma chave aleatória anônima (CSPRNG 128-bit hex) por navegador
 * para isolar agendamentos sem coletar qualquer dado pessoal (LGPD).
 */
export function getLocalOwnerHash(): string {
  if (typeof window === "undefined") return "server_ssr_context";
  try {
    const existing = window.localStorage.getItem(OWNER_HASH_STORAGE_KEY);
    if (existing && /^[a-f0-9]{24,64}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    const generated = Array.from(bytes, (b) =>
      b.toString(16).padStart(2, "0")
    ).join("");
    window.localStorage.setItem(OWNER_HASH_STORAGE_KEY, generated);
    return generated;
  } catch {
    // localStorage indisponível (ex.: modo privado): identidade aleatória só desta aba.
    // Nunca uma constante — todos os usuários nessa situação compartilhariam os mesmos dados.
    return getEphemeralOwnerHash();
  }
}

let ephemeralOwnerHash: string | null = null;

function getEphemeralOwnerHash(): string {
  if (ephemeralOwnerHash) return ephemeralOwnerHash;
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  ephemeralOwnerHash = Array.from(bytes, (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
  return ephemeralOwnerHash;
}

function normalizeRoomKey(roomCode: string): string {
  return roomCode.trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
}

export function saveRoomHostToken(roomCode: string, hostToken: string): void {
  if (typeof window === "undefined" || !hostToken) return;
  const key = normalizeRoomKey(roomCode);
  if (!key) return;
  try {
    const raw = window.localStorage.getItem(HOST_TOKENS_STORAGE_KEY);
    const parsed: Record<string, string> = raw ? JSON.parse(raw) : {};
    parsed[key] = hostToken;
    // Mantém apenas os 80 tokens mais recentes
    const entries = Object.entries(parsed).slice(-80);
    window.localStorage.setItem(
      HOST_TOKENS_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries))
    );
  } catch {
    // ignore storage quota errors
  }
}

export function getRoomHostToken(roomCode: string): string | null {
  if (typeof window === "undefined") return null;
  const key = normalizeRoomKey(roomCode);
  if (!key) return null;
  try {
    const raw = window.localStorage.getItem(HOST_TOKENS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return typeof parsed[key] === "string" ? parsed[key] : null;
  } catch {
    return null;
  }
}

/**
 * Solicita ao `api-freeting` um `hostToken` assinado ao criar uma sala instantânea.
 */
const inflightHostClaims = new Map<string, Promise<string | null>>();

export function claimRoomHostToken(roomCode: string): Promise<string | null> {
  const existing = getRoomHostToken(roomCode);
  if (existing) return Promise.resolve(existing);

  // A Home e a sala disparam a reivindicação quase juntas. Sem isto, a segunda
  // requisição perde a corrida e o servidor responde 409 (erro no console).
  const key = normalizeRoomKey(roomCode);
  const pending = inflightHostClaims.get(key);
  if (pending) return pending;

  const request = requestHostClaim(roomCode).finally(() => {
    inflightHostClaims.delete(key);
  });
  inflightHostClaims.set(key, request);
  return request;
}

async function requestHostClaim(roomCode: string): Promise<string | null> {
  try {
    const res = await fetch(getApiEndpoint("/api/rooms/claim-host"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomCode }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; hostToken?: string };
    if (data.ok && typeof data.hostToken === "string" && data.hostToken) {
      saveRoomHostToken(roomCode, data.hostToken);
      return data.hostToken;
    }
  } catch {
    // ignore offline mode
  }
  return null;
}

/**
 * Dispara um ping silencioso em `/api/health` ao abrir o Lobby/Home para acordar
 * instâncias gratuitas do Render antes da entrada efetiva na chamada.
 */
export function warmUpApiBackend(): void {
  if (typeof window === "undefined") return;
  fetch(getApiEndpoint("/api/health"), {
    method: "GET",
    mode: "cors",
    cache: "no-store",
  }).catch(() => {});
}
