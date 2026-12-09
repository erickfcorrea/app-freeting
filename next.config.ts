import type { NextConfig } from "next";
import path from "path";

const configuredApiOrigin = (process.env.NEXT_PUBLIC_API_URL || "")
  .trim()
  .replace(/\/+$/, "");

const configuredWsOrigin = configuredApiOrigin.startsWith("https://")
  ? `wss://${configuredApiOrigin.slice("https://".length)}`
  : configuredApiOrigin.startsWith("http://")
    ? `ws://${configuredApiOrigin.slice("http://".length)}`
    : "";

const isDev = process.env.NODE_ENV !== "production";

// Só os destinos que o app usa de fato: sem curingas amplos, um script injetado
// não consegue mandar dados para um servidor qualquer.
const connectSources = [
  "'self'",
  ...(isDev
    ? ["http://localhost:4000", "ws://localhost:4000", "http://127.0.0.1:4000", "ws://127.0.0.1:4000"]
    : []),
  "https://api-freeting.onrender.com",
  "wss://api-freeting.onrender.com",
  configuredApiOrigin,
  configuredWsOrigin,
  // Salas grandes: o navegador conecta direto ao LiveKit Cloud (sinalização + regiões).
  "https://*.livekit.cloud",
  "wss://*.livekit.cloud",
  "https://vercel.live",
]
  .filter(Boolean)
  .join(" ");

const cspDirectives = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://vercel.live",
  "style-src 'self' 'unsafe-inline' https://vercel.live",
  "img-src 'self' data: blob: https://vercel.live https://vercel.com",
  "media-src 'self' blob: mediastream:",
  `connect-src ${connectSources}`,
  "font-src 'self' data: https://assets.vercel.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // Só o portfólio do autor pode mostrar o app dentro de um iframe (vitrine).
  "frame-ancestors 'self' https://erickdeveloper.vercel.app",
  "upgrade-insecure-requests",
].join("; ");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingRoot: path.resolve(__dirname),
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: cspDirectives,
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "Referrer-Policy",
            value: "no-referrer",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-DNS-Prefetch-Control",
            value: "off",
          },
          {
            key: "X-Permitted-Cross-Domain-Policies",
            value: "none",
          },
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin-allow-popups",
          },
          {
            key: "Permissions-Policy",
            value:
              "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
