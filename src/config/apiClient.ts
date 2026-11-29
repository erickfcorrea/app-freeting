/**
 * Configuração centralizada de comunicação com o backend independente `api-freeting`.
 */

const DEFAULT_LOCAL_API = "http://localhost:4000";

export function getApiBaseUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_API_URL || DEFAULT_LOCAL_API).trim();
  return raw.replace(/\/+$/, "");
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
