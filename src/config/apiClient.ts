/**
 * Configuração centralizada de comunicação com o backend independente `api-freeting`.
 * - Em ambiente local (`localhost` / `127.0.0.1` / `development`): usa `http://localhost:4000`.
 * - Em produção (Render / Vercel): usa `NEXT_PUBLIC_API_URL` ou o endpoint oficial `https://api-freeting.onrender.com`.
 */

const DEFAULT_LOCAL_API = "http://localhost:4000";
const DEFAULT_PRODUCTION_API = "https://api-freeting.onrender.com";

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
