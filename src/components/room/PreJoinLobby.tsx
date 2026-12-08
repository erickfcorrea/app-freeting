"use client";

import type { ReactNode } from "react";
import {
  Contrast,
  Mic,
  MicOff,
  RefreshCw,
  Settings,
  ShieldCheck,
  Video,
  VideoOff,
} from "lucide-react";

export interface PreJoinLobbyProps {
  roomCode: string;
  isCreator: boolean;
  displayName: string;
  onDisplayNameChange: (name: string) => void;
  isMuted: boolean;
  isCameraOff: boolean;
  isVirtualCamera: boolean;
  micInputLevel: number;
  mirrorVideo: boolean;
  highContrastMode: boolean;
  statusToast: string | null;
  bindVideoRef: (el: HTMLVideoElement | null) => void;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onFlipCamera: () => void;
  onToggleHighContrast: () => void;
  onOpenDevices: () => void;
  onBack: () => void;
  /** Chamado ao enviar o formulário ("Participar agora" / "Iniciar reunião"). */
  onSubmit: () => void;
  /** Modal de dispositivos montado pelo componente pai (o mesmo da sala). */
  deviceSelector: ReactNode;
}

/**
 * Tela de pré-entrada: testar câmera/microfone e escolher o nome antes de entrar.
 * Usada por quem chega pelo convite e por quem cria a reunião.
 */
export function PreJoinLobby({
  roomCode,
  isCreator,
  displayName,
  onDisplayNameChange,
  isMuted,
  isCameraOff,
  isVirtualCamera,
  micInputLevel,
  mirrorVideo,
  highContrastMode,
  statusToast,
  bindVideoRef,
  onToggleMic,
  onToggleCamera,
  onFlipCamera,
  onToggleHighContrast,
  onOpenDevices,
  onBack,
  onSubmit,
  deviceSelector,
}: PreJoinLobbyProps) {
  return (
    <div
      className={`min-h-[100dvh] safe-top safe-bottom flex flex-col ${
        highContrastMode
          ? "bg-black text-white"
          : "bg-[#0D1016] text-[#F1F5F9]"
      }`}
    >
      {statusToast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 max-w-[90vw] bg-[#151A23] ring-1 ring-teal-400/40 text-white px-4 py-2 rounded-xl text-xs font-semibold shadow-2xl">
          {statusToast}
        </div>
      )}

      <header className="h-16 px-4 sm:px-6 flex items-center justify-between border-b border-white/[0.08] shrink-0">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center cursor-pointer"
          aria-label="Voltar para o início do FREETING"
        >
          {/* SVG pequeno: next/image não otimiza SVG, então <img> é o adequado aqui. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/freeting-logo.svg"
            alt="FREETING"
            className="h-6 sm:h-7 w-auto select-none"
          />
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenDevices}
            aria-label="Configurar microfone, câmera e alto-falante"
            className="h-9 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 bg-white/[0.06] text-slate-200 ring-1 ring-white/10 hover:bg-white/10 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-teal-400" />
            <span className="hidden sm:inline">Dispositivos</span>
          </button>
          <button
            type="button"
            onClick={onToggleHighContrast}
            aria-pressed={highContrastMode}
            aria-label="Alternar modo de Alto Contraste"
            className={`h-9 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              highContrastMode
                ? "bg-yellow-400 text-black font-bold"
                : "bg-white/[0.06] text-slate-200 ring-1 ring-white/10 hover:bg-white/10"
            }`}
          >
            <Contrast className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Alto Contraste</span>
          </button>
          <span className="font-mono-tabular text-xs font-semibold text-teal-300 bg-teal-500/15 ring-1 ring-teal-400/30 px-3 py-1.5 rounded-xl">
            {roomCode}
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-center">
        <div
          className={`lg:col-span-7 rounded-[26px] p-3 ${
            highContrastMode
              ? "bg-black border-2 border-yellow-400"
              : "bg-[#151A23] ring-1 ring-white/10 shadow-2xl"
          }`}
        >
          <div className="bg-[#080A0F] rounded-[16px] aspect-[4/3] sm:aspect-video relative overflow-hidden flex items-center justify-center ring-1 ring-white/[0.08]">
            {!isCameraOff ? (
              <video
                ref={bindVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${
                  mirrorVideo ? "-scale-x-100" : ""
                }`}
              />
            ) : (
              <div className="text-center space-y-3 px-4">
                <div className="w-18 h-18 sm:w-20 sm:h-20 rounded-3xl bg-teal-500/20 ring-1 ring-teal-400/35 text-teal-300 text-2xl font-bold flex items-center justify-center mx-auto">
                  {(displayName.trim() || "P").charAt(0).toUpperCase()}
                </div>
                <p className="text-xs sm:text-sm text-slate-300 font-medium">
                  A câmera está desligada
                </p>
              </div>
            )}

            <div className="absolute top-3.5 left-3.5 bg-black/75 backdrop-blur-md ring-1 ring-white/15 rounded-xl px-3 py-1.5 flex items-center gap-2 text-[11px] text-white">
              {isMuted ? (
                <>
                  <MicOff className="w-3.5 h-3.5 text-rose-400" />
                  <span className="text-rose-300 font-semibold">Mudo</span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5 text-teal-400" />
                  <div className="w-16 h-1.5 bg-white/15 rounded-full overflow-hidden">
                    <div
                      style={{ width: `${Math.max(10, micInputLevel)}%` }}
                      className="h-full bg-teal-400 transition-all duration-75"
                    />
                  </div>
                </>
              )}
            </div>

            {!isCameraOff && !isVirtualCamera && (
              <button
                type="button"
                onClick={onFlipCamera}
                title="Inverter câmera (Frontal / Traseira)"
                aria-label="Inverter câmera"
                className="absolute top-3.5 right-3.5 w-10 h-10 rounded-xl bg-black/75 hover:bg-black/90 ring-1 ring-white/15 text-white flex items-center justify-center cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}

            <div className="absolute bottom-3.5 inset-x-3.5 flex items-center justify-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={onToggleMic}
                aria-pressed={!isMuted}
                aria-label={isMuted ? "Ativar microfone" : "Desativar microfone"}
                className={`h-11 px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer shadow-lg ${
                  isMuted
                    ? "bg-slate-700 hover:bg-slate-600 text-white ring-1 ring-white/25"
                    : "bg-[#0F766E] hover:bg-[#115E59] text-white"
                }`}
              >
                {isMuted ? (
                  <>
                    <MicOff className="w-4 h-4" />
                    <span>Microfone desativado</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4" />
                    <span>Microfone ativo</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onToggleCamera}
                aria-pressed={!isCameraOff}
                aria-label={isCameraOff ? "Ativar câmera" : "Desativar câmera"}
                className={`h-11 px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer shadow-lg ${
                  isCameraOff
                    ? "bg-slate-700 hover:bg-slate-600 text-white ring-1 ring-white/25"
                    : "bg-[#0F766E] hover:bg-[#115E59] text-white"
                }`}
              >
                {isCameraOff ? (
                  <>
                    <VideoOff className="w-4 h-4" />
                    <span>Câmera desligada</span>
                  </>
                ) : (
                  <>
                    <Video className="w-4 h-4" />
                    <span>Câmera ativa</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
          className={`lg:col-span-5 rounded-[26px] p-6 sm:p-7 space-y-5 w-full ${
            highContrastMode
              ? "bg-black border-2 border-yellow-400"
              : "bg-[#151A23] ring-1 ring-white/10 shadow-2xl"
          }`}
        >
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white">
              {isCreator ? "Pronto para começar?" : "Pronto para participar?"}
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1.5">
              Sala:{" "}
              <code className="font-mono-tabular font-bold text-teal-300">
                {roomCode}
              </code>
            </p>
          </div>

          <div>
            <label
              htmlFor="prejoin-display-name"
              className="block text-xs font-semibold text-slate-300 mb-1.5"
            >
              Qual é o seu nome?
            </label>
            <input
              id="prejoin-display-name"
              type="text"
              value={displayName}
              onChange={(e) => onDisplayNameChange(e.target.value)}
              placeholder={
                isCreator
                  ? "Como os convidados vão te ver (opcional)"
                  : "Digite seu nome para entrar"
              }
              maxLength={60}
              autoComplete="name"
              className="w-full bg-[#0D1016] ring-1 ring-white/15 focus:ring-2 focus:ring-teal-400 rounded-xl px-4 py-3 text-base text-white placeholder-slate-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
            <button
              type="submit"
              className={`h-12 px-6 rounded-xl text-sm font-bold transition cursor-pointer flex-1 ${
                highContrastMode
                  ? "bg-yellow-400 text-black font-extrabold"
                  : "bg-[#0F766E] hover:bg-[#115E59] text-white shadow-lg"
              }`}
            >
              {isCreator ? "Iniciar reunião" : "Participar agora"}
            </button>
            <button
              type="button"
              onClick={onBack}
              className="h-12 px-5 rounded-xl bg-white/[0.06] hover:bg-white/10 ring-1 ring-white/10 text-sm font-semibold text-slate-200 transition cursor-pointer"
            >
              Voltar
            </button>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
            <span>
              Conexão P2P protegida com criptografia em trânsito (LGPD). Sem necessidade de cadastro ou conta.
            </span>
          </p>
        </form>
      </main>
      {deviceSelector}
    </div>
  );
}
