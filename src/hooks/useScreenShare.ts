"use client";

import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { releaseMediaStream } from "@/domain/unlimitedRecorder";
import type { LiveUnlimitedMediaRecorder } from "@/services/recordingVault";
import type { FreetingWebRtcRoomEngine, RoomParticipant } from "@/services/webrtcRoomEngine";

export interface UseScreenShareOptions {
  isScreenSharing: boolean;
  setIsScreenSharing: Dispatch<SetStateAction<boolean>>;
  setShowLocalScreenPreview: Dispatch<SetStateAction<boolean>>;
  isCameraOff: boolean;
  setParticipants: Dispatch<SetStateAction<RoomParticipant[]>>;
  screenStreamRef: MutableRefObject<MediaStream | null>;
  webrtcEngineRef: MutableRefObject<FreetingWebRtcRoomEngine | null>;
  recorderRef: MutableRefObject<LiveUnlimitedMediaRecorder | null>;
  getEffectiveOutboundStream: () => MediaStream | null;
  unlockAndNudgeRemoteAudio: () => void;
  showToast: (msg: string) => void;
}

const DISPLAY_CONSTRAINTS = {
  video: {
    width: { ideal: 1920, max: 1920 },
    height: { ideal: 1080, max: 1080 },
    frameRate: { ideal: 15, max: 30 },
  },
  audio: true,
  selfBrowserSurface: "exclude",
  surfaceSwitching: "include",
  systemAudio: "include",
} as DisplayMediaStreamOptions;

/**
 * Compartilhamento de tela: iniciar (ou trocar de janela no meio), parar e alternar.
 * O estado `isScreenSharing` pertence à sala; aqui ficam as ações.
 */
export function useScreenShare({
  isScreenSharing,
  setIsScreenSharing,
  setShowLocalScreenPreview,
  isCameraOff,
  setParticipants,
  screenStreamRef,
  webrtcEngineRef,
  recorderRef,
  getEffectiveOutboundStream,
  unlockAndNudgeRemoteAudio,
  showToast,
}: UseScreenShareOptions) {
  // Valores sempre atuais para o encerramento disparado pelo próprio navegador
  // ("Parar compartilhamento"), que acontece muito depois de a apresentação começar.
  const latest = useRef({ isCameraOff, getEffectiveOutboundStream, showToast });
  useEffect(() => {
    latest.current = { isCameraOff, getEffectiveOutboundStream, showToast };
  });

  /** Encerra a apresentação e avisa os outros (botão da sala ou barra do navegador). */
  const endScreenShare = useCallback(() => {
    const { isCameraOff: camOff, getEffectiveOutboundStream: outbound, showToast: toast } = latest.current;
    releaseMediaStream(screenStreamRef.current);
    screenStreamRef.current = null;
    setIsScreenSharing(false);
    setShowLocalScreenPreview(false);
    setParticipants((prev) =>
      prev.map((p) => (p.isLocal ? { ...p, isScreenSharing: false, isCameraOff: camOff } : p))
    );
    webrtcEngineRef.current?.updateLocalParticipantMeta({ isScreenSharing: false, isCameraOff: camOff });
    webrtcEngineRef.current?.updateLocalStream(outbound());
    toast("Apresentação de tela encerrada");
  }, [screenStreamRef, setIsScreenSharing, setShowLocalScreenPreview, setParticipants, webrtcEngineRef]);

  const startOrSwitchScreenShare = useCallback(async () => {
    unlockAndNudgeRemoteAudio();

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== "function"
    ) {
      showToast("Compartilhamento de tela disponível apenas em navegadores de computador.");
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia(DISPLAY_CONSTRAINTS);

      // Trocar de janela/aba no meio da apresentação: libera a captura anterior
      if (screenStreamRef.current) releaseMediaStream(screenStreamRef.current);
      screenStreamRef.current = displayStream;

      const videoTrack = displayStream.getVideoTracks()[0];
      if (videoTrack) {
        if ("contentHint" in videoTrack) {
          try {
            videoTrack.contentHint = "detail";
          } catch {
            // navegador sem suporte a contentHint
          }
        }
        videoTrack.onended = () => {
          // Só encerra se esta ainda for a captura ativa (não uma já trocada)
          if (screenStreamRef.current === displayStream) endScreenShare();
        };
      }

      setShowLocalScreenPreview(false);
      setIsScreenSharing(true);
      setParticipants((prev) => prev.map((p) => (p.isLocal ? { ...p, isScreenSharing: true } : p)));
      webrtcEngineRef.current?.updateLocalParticipantMeta({ isScreenSharing: true, isCameraOff: false });
      recorderRef.current?.attachAudioStream(displayStream);
      webrtcEngineRef.current?.updateLocalStream(getEffectiveOutboundStream());
      showToast("Apresentando tela (Proteção Anti-Espelho Infinito ativa)");
    } catch {
      if (!isScreenSharing) showToast("Compartilhamento de tela cancelado");
    }
  }, [
    isScreenSharing,
    getEffectiveOutboundStream,
    unlockAndNudgeRemoteAudio,
    showToast,
    endScreenShare,
    screenStreamRef,
    setIsScreenSharing,
    setShowLocalScreenPreview,
    setParticipants,
    webrtcEngineRef,
    recorderRef,
  ]);

  const toggleScreenShare = useCallback(async () => {
    if (!isScreenSharing) await startOrSwitchScreenShare();
    else endScreenShare();
  }, [isScreenSharing, startOrSwitchScreenShare, endScreenShare]);

  return { startOrSwitchScreenShare, stopScreenShare: endScreenShare, toggleScreenShare };
}
