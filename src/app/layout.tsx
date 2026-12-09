import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { ServiceWorkerRegistrar } from "@/components/pwa/ServiceWorkerRegistrar";
import "./globals.css";

// Fontes hospedadas no próprio repositório (variáveis, latin): o build não depende mais
// do download do Google Fonts, que falhava de forma intermitente na CI.
const sansFont = localFont({
  src: "./fonts/plus-jakarta-sans-latin-wght-normal.woff2",
  variable: "--font-sans",
  weight: "200 800",
  display: "swap",
});

const monoFont = localFont({
  src: "./fonts/jetbrains-mono-latin-wght-normal.woff2",
  variable: "--font-mono",
  weight: "100 800",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F5F7FA" },
    { media: "(prefers-color-scheme: dark)", color: "#0D1016" },
  ],
};

// Preview de links (WhatsApp etc.): a imagem precisa vir do mesmo domínio que
// serve o app. Na Vercel usamos o domínio de produção dela; o Render dorme no
// plano grátis e o WhatsApp desiste antes de ele acordar.
const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "https://app-freeting.onrender.com");
const SITE_DESCRIPTION =
  "Videoconferências e gravações sem limite de tempo, WebRTC P2P direto e legendas ao vivo.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "FREETING",
  description: SITE_DESCRIPTION,
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/pwa-icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "FREETING",
    locale: "pt_BR",
    title: "FREETING — videoconferências sem conta e sem limite de tempo",
    description: SITE_DESCRIPTION,
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "FREETING — videoconferências sem conta e sem limite de tempo",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "FREETING",
    description: SITE_DESCRIPTION,
    images: ["/og-image.png"],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "FREETING",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" className={`${sansFont.variable} ${monoFont.variable}`}>
      <body className="antialiased selection:bg-teal-500/25 selection:text-teal-900 dark:selection:text-teal-100 overscroll-none">
        <ServiceWorkerRegistrar />
        {children}
      </body>
    </html>
  );
}
