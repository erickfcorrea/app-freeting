"use client";

import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { Zap, ShieldCheck, Trash2 } from "lucide-react";
import { saveLgpdConsent, LGPD_ROPA_OPERATIONS } from "@/domain/lgpdCompliance";
import type { FreetingWebRtcRoomEngine } from "@/services/webrtcRoomEngine";
import type { DesktopGridDensity, StageLayoutMode } from "./MeetingRoomView";

export interface SecurityPanelProps {
  isCreatorRole: boolean;
  isWaitingRoomEnabled: boolean;
  setIsWaitingRoomEnabled: Dispatch<SetStateAction<boolean>>;
  lowDataMode: boolean;
  setLowDataMode: Dispatch<SetStateAction<boolean>>;
  desktopGridDensity: DesktopGridDensity;
  setDesktopGridDensity: Dispatch<SetStateAction<DesktopGridDensity>>;
  setGalleryPage: Dispatch<SetStateAction<number>>;
  isRoomLocked: boolean;
  setIsRoomLocked: Dispatch<SetStateAction<boolean>>;
  lgpdAutoMask: boolean;
  setLgpdAutoMask: Dispatch<SetStateAction<boolean>>;
  lgpdScreenPrivacy: boolean;
  setLgpdScreenPrivacy: Dispatch<SetStateAction<boolean>>;
  lgpdIpRelay: boolean;
  setLgpdIpRelay: Dispatch<SetStateAction<boolean>>;
  layoutMode: StageLayoutMode;
  setLayoutMode: Dispatch<SetStateAction<StageLayoutMode>>;
  setPinnedParticipantId: Dispatch<SetStateAction<string | null>>;
  webrtcEngineRef: MutableRefObject<FreetingWebRtcRoomEngine | null>;
  showToast: (msg: string, isExternalEvent?: boolean) => void;
  handleClearSessionTracesLgpd: () => void;
}

/** Gaveta "Segurança e LGPD": sala de espera, tranca, economia de dados, layout e privacidade. */
export function SecurityPanel({
  isCreatorRole,
  isWaitingRoomEnabled,
  setIsWaitingRoomEnabled,
  lowDataMode,
  setLowDataMode,
  desktopGridDensity,
  setDesktopGridDensity,
  setGalleryPage,
  isRoomLocked,
  setIsRoomLocked,
  lgpdAutoMask,
  setLgpdAutoMask,
  lgpdScreenPrivacy,
  setLgpdScreenPrivacy,
  lgpdIpRelay,
  setLgpdIpRelay,
  layoutMode,
  setLayoutMode,
  setPinnedParticipantId,
  webrtcEngineRef,
  showToast,
  handleClearSessionTracesLgpd,
}: SecurityPanelProps) {
  return (
    <div className="space-y-3">
      <div className="p-3.5 rounded-xl bg-white/[0.04] ring-1 ring-white/10 space-y-2.5">
        <div className="font-semibold text-white flex items-center gap-1.5">
          <Zap className="w-4 h-4 text-emerald-400" />
          Desempenho & Densidade da Grade
        </div>
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-white font-medium">
              Modo Economia de Dados / Salas Cheias
            </div>
            <div className="text-[11px] text-slate-400">
              Prioriza voz e tela compartilhada pausando câmeras secundárias
            </div>
          </div>
          <input
            type="checkbox"
            checked={lowDataMode}
            onChange={(e) => setLowDataMode(e.target.checked)}
            className="w-5 h-5 accent-emerald-500 shrink-0"
          />
        </label>

        <div className="pt-1 hidden md:block">
          <div className="text-[11px] text-slate-400 mb-1.5">
            Máximo de vídeos por página no desktop:
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {([4, 9, 16] as DesktopGridDensity[]).map((num) => (
              <button
                key={num}
                type="button"
                onClick={() => {
                  setDesktopGridDensity(num);
                  setGalleryPage(0);
                  setLayoutMode("auto");
                  setPinnedParticipantId(null);
                }}
                className={`py-1.5 rounded-lg font-semibold cursor-pointer ${
                  desktopGridDensity === num &&
                  layoutMode !== "spotlight"
                    ? "bg-emerald-500 text-slate-950"
                    : "bg-[#080A0F] text-slate-300 hover:bg-white/10"
                }`}
              >
                {num} vídeos
              </button>
            ))}
          </div>
        </div>
      </div>

      {isCreatorRole && (
        <div className="p-3.5 rounded-xl bg-white/[0.04] ring-1 ring-white/10 flex items-center justify-between gap-3">
          <div>
            <div className="font-medium text-white">
              Sala de Espera (aprovar entrada)
            </div>
            <div className="text-[11px] text-slate-400">
              Novos convidados aguardam sua permissão antes de entrar
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Sala de espera: aprovar entrada de cada participante"
            checked={isWaitingRoomEnabled}
            onChange={(e) => {
              const nextVal = e.target.checked;
              setIsWaitingRoomEnabled(nextVal);
              webrtcEngineRef.current?.setWaitingRoomEnabled(
                nextVal
              );
              showToast(
                nextVal
                  ? "Sala de Espera ativada"
                  : "Sala de Espera desativada"
              );
            }}
            className="w-5 h-5 accent-emerald-500 shrink-0"
          />
        </div>
      )}

      <div className="p-3.5 rounded-xl bg-white/[0.04] ring-1 ring-white/10 flex items-center justify-between gap-3">
        <div>
          <div className="font-medium text-white">
            Trancar entrada na sala
          </div>
          <div className="text-[11px] text-slate-400">
            Impede novas conexões P2P enquanto ativa
          </div>
        </div>
        <input
          type="checkbox"
          aria-label="Trancar entrada na sala"
          checked={isRoomLocked}
          onChange={(e) => {
            const nextLocked = e.target.checked;
            setIsRoomLocked(nextLocked);
            webrtcEngineRef.current?.setRoomLocked(nextLocked);
            showToast(
              nextLocked
                ? "Sala trancada pelo organizador"
                : "Sala destrancada"
            );
          }}
          className="w-5 h-5 accent-emerald-500 shrink-0"
        />
      </div>

      <div className="p-3.5 rounded-xl bg-white/[0.04] ring-1 ring-white/10 space-y-3">
        <div className="font-semibold text-emerald-300 flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4" />
          Conformidade LGPD (Lei nº 13.709/2018)
        </div>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="font-medium text-white">
              Mascaramento Automático DLP
            </div>
            <div className="text-[11px] text-slate-400">
              Ocultar CPF, CNPJ, cartão, e-mail e telefone no chat, legendas e atas
            </div>
          </div>
          <input
            type="checkbox"
            checked={lgpdAutoMask}
            onChange={(e) => {
              const checked = e.target.checked;
              setLgpdAutoMask(checked);
              saveLgpdConsent({ autoMaskPersonalData: checked });
              showToast(
                checked
                  ? "Mascaramento automático LGPD ativado"
                  : "Mascaramento automático LGPD desativado"
              );
            }}
            className="w-5 h-5 accent-emerald-500 shrink-0"
          />
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="font-medium text-white">
              Escudo LGPD na Transmissão de Tela
            </div>
            <div className="text-[11px] text-slate-400">
              Oculta avisos de chat enquanto você apresenta
            </div>
          </div>
          <input
            type="checkbox"
            checked={lgpdScreenPrivacy}
            onChange={(e) => {
              const checked = e.target.checked;
              setLgpdScreenPrivacy(checked);
              saveLgpdConsent({
                screenSharePrivacyShield: checked,
              });
            }}
            className="w-5 h-5 accent-emerald-500 shrink-0"
          />
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="font-medium text-white">
              Ocultar Meu IP Real (Relay TURN · Art. 46)
            </div>
            <div className="text-[11px] text-slate-400">
              Força roteamento via servidor TURN sem expor seu IP direto
            </div>
          </div>
          <input
            type="checkbox"
            checked={lgpdIpRelay}
            onChange={(e) => {
              const checked = e.target.checked;
              setLgpdIpRelay(checked);
              saveLgpdConsent({ ipRelayPrivacyMode: checked });
              showToast(
                checked
                  ? "Modo de anonimização de IP (Relay TURN) ativado"
                  : "Conexão P2P híbrida padrão restaurada"
              );
            }}
            className="w-5 h-5 accent-emerald-500 shrink-0"
          />
        </label>

        <button
          type="button"
          onClick={handleClearSessionTracesLgpd}
          className="w-full h-9 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 ring-1 ring-rose-400/35 text-rose-300 font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Limpar dados efêmeros desta sessão (Art. 18)</span>
        </button>
      </div>

      <div className="p-3.5 rounded-xl bg-white/[0.04] ring-1 ring-white/10 space-y-2">
        <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
          Registro de Tratamento (Art. 37 LGPD)
        </div>
        {LGPD_ROPA_OPERATIONS.map((op) => (
          <div
            key={op.id}
            className="bg-[#080A0F] rounded-lg p-2.5 space-y-0.5 ring-1 ring-white/[0.05]"
          >
            <div className="font-medium text-white">
              {op.feature}
            </div>
            <div className="text-[10px] text-emerald-300">
              {op.legalBasis}
            </div>
            <div className="text-[10px] text-slate-400">
              {op.protectionMeasure}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
