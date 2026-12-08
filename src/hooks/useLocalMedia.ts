"use client";

import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { createVirtualCameraStream, type LiveUnlimitedMediaRecorder } from "@/services/recordingVault";
import type { FreetingWebRtcRoomEngine, RoomParticipant } from "@/services/webrtcRoomEngine";

export interface UseLocalMediaOptions {
  roomCode: string;
  displayName: string;
  isMuted: boolean;
  setIsMuted: Dispatch<SetStateAction<boolean>>;
  isCameraOff: boolean;
  setIsCameraOff: Dispatch<SetStateAction<boolean>>;
  setIsVirtualCamera: Dispatch<SetStateAction<boolean>>;
  cameraFacingMode: "user" | "environment";
  setCameraFacingMode: Dispatch<SetStateAction<"user" | "environment">>;
  selectedMicId: string;
  setSelectedMicId: Dispatch<SetStateAction<string>>;
  selectedCamId: string;
  setSelectedCamId: Dispatch<SetStateAction<string>>;
  setSelectedSpeakerId: Dispatch<SetStateAction<string>>;
  setOpenDeviceMenu: Dispatch<SetStateAction<null | "mic" | "camera">>;
  setAudioWakeTick: Dispatch<SetStateAction<number>>;
  setParticipants: Dispatch<SetStateAction<RoomParticipant[]>>;
  localStreamRef: MutableRefObject<MediaStream | null>;
  localVideoElRef: MutableRefObject<HTMLVideoElement | null>;
  lobbyVideoElRef: MutableRefObject<HTMLVideoElement | null>;
  stopVirtualCamRef: MutableRefObject<(() => void) | null>;
  recorderRef: MutableRefObject<LiveUnlimitedMediaRecorder | null>;
  webrtcEngineRef: MutableRefObject<FreetingWebRtcRoomEngine | null>;
  getEffectiveOutboundStream: () => MediaStream | null;
  startMicLevelMonitor: (stream: MediaStream | null) => void;
  refreshMediaDevices: () => Promise<void> | void;
  unlockAndNudgeRemoteAudio: () => void;
  muteLocalMicSilently: (reasonToast?: string) => void;
  showToast: (msg: string) => void;
}

/**
 * Microfone e câmera locais: capturar (com fallback e câmera virtual), ligar/desligar,
 * virar a câmera do celular e trocar de dispositivo. O estado continua na sala, que o
 * compartilha com o engine, a gravação e a interface; aqui ficam as ações.
 */
export function useLocalMedia({
  roomCode,
  displayName,
  isMuted,
  setIsMuted,
  isCameraOff,
  setIsCameraOff,
  setIsVirtualCamera,
  cameraFacingMode,
  setCameraFacingMode,
  selectedMicId,
  setSelectedMicId,
  selectedCamId,
  setSelectedCamId,
  setSelectedSpeakerId,
  setOpenDeviceMenu,
  setAudioWakeTick,
  setParticipants,
  localStreamRef,
  localVideoElRef,
  lobbyVideoElRef,
  stopVirtualCamRef,
  recorderRef,
  webrtcEngineRef,
  getEffectiveOutboundStream,
  startMicLevelMonitor,
  refreshMediaDevices,
  unlockAndNudgeRemoteAudio,
  muteLocalMicSilently,
  showToast,
}: UseLocalMediaOptions) {
  const acquireMicrophoneTrack = useCallback(
    async (preferredDeviceId?: string): Promise<boolean> => {
      unlockAndNudgeRemoteAudio();

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        showToast(
          "Microfone indisponível sem HTTPS. Acesse via https://freeting.vercel.app."
        );
        return false;
      }

      const targetDeviceId = preferredDeviceId ?? selectedMicId;

      try {
        let audioStream: MediaStream;
        try {
          audioStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              ...(targetDeviceId ? { deviceId: { exact: targetDeviceId } } : {}),
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        } catch {
          audioStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        }

        const newTrack = audioStream.getAudioTracks()[0];
        if (!newTrack) {
          showToast("Nenhuma faixa de áudio encontrada no microfone.");
          return false;
        }
        newTrack.enabled = true;

        const usedDeviceId = newTrack.getSettings?.().deviceId;
        if (usedDeviceId) {
          setSelectedMicId(usedDeviceId);
        }

        if (!localStreamRef.current) {
          localStreamRef.current = new MediaStream();
        }
        localStreamRef.current.getAudioTracks().forEach((old) => {
          if (old !== newTrack) {
            old.stop();
            localStreamRef.current?.removeTrack(old);
          }
        });
        localStreamRef.current.addTrack(newTrack);

        recorderRef.current?.attachAudioStream(localStreamRef.current);
        webrtcEngineRef.current?.updateLocalStream(getEffectiveOutboundStream());
        startMicLevelMonitor(localStreamRef.current);
        refreshMediaDevices();

        unlockAndNudgeRemoteAudio();
        setTimeout(() => unlockAndNudgeRemoteAudio(), 280);

        return true;
      } catch {
        showToast(
          "Permissão negada ou nenhum microfone detectado no dispositivo."
        );
        return false;
      }
    },
    [
      localStreamRef,
      recorderRef,
      setSelectedMicId,
      webrtcEngineRef,
      selectedMicId,
      getEffectiveOutboundStream,
      startMicLevelMonitor,
      refreshMediaDevices,
      unlockAndNudgeRemoteAudio,
      showToast,
    ]
  );

  const handleToggleMic = useCallback(async () => {
    unlockAndNudgeRemoteAudio();

    if (isMuted) {
      const existingLiveTrack = localStreamRef.current
        ?.getAudioTracks()
        .find((t) => t.readyState === "live");

      if (existingLiveTrack) {
        existingLiveTrack.enabled = true;
        setIsMuted(false);
        webrtcEngineRef.current?.updateLocalStream(getEffectiveOutboundStream());
        webrtcEngineRef.current?.updateLocalParticipantMeta({
          isMuted: false,
        });
        setParticipants((prev) =>
          prev.map((p) => (p.isLocal ? { ...p, isMuted: false } : p))
        );
        startMicLevelMonitor(localStreamRef.current);
        showToast("Microfone ativado");
        return;
      }

      const ok = await acquireMicrophoneTrack();
      if (!ok) {
        setIsMuted(true);
        return;
      }

      setIsMuted(false);
      webrtcEngineRef.current?.updateLocalParticipantMeta({
        isMuted: false,
      });
      setParticipants((prev) =>
        prev.map((p) => (p.isLocal ? { ...p, isMuted: false } : p))
      );
      showToast("Microfone ativado");
    } else {
      muteLocalMicSilently("Microfone desativado");
    }
  }, [
      localStreamRef,
      setIsMuted,
      setParticipants,
      webrtcEngineRef,
    isMuted,
    acquireMicrophoneTrack,
    getEffectiveOutboundStream,
    startMicLevelMonitor,
    unlockAndNudgeRemoteAudio,
    muteLocalMicSilently,
    showToast,
  ]);

  const acquireCameraTrack = useCallback(
    async (options?: {
      facingMode?: "user" | "environment";
      deviceId?: string;
    }): Promise<void> => {
      unlockAndNudgeRemoteAudio();

      const desiredFacing = options?.facingMode ?? cameraFacingMode;
      const desiredDeviceId = options?.deviceId ?? selectedCamId;
      const labelName = displayName.trim() || "Você";

      if (stopVirtualCamRef.current) {
        stopVirtualCamRef.current();
        stopVirtualCamRef.current = null;
      }

      localStreamRef.current?.getVideoTracks().forEach((old) => {
        old.stop();
        localStreamRef.current?.removeTrack(old);
      });

      let acquiredVideoStream: MediaStream | null = null;
      let usingVirtual = false;

      if (
        typeof navigator !== "undefined" &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === "function"
      ) {
        try {
          if (desiredDeviceId && !options?.facingMode) {
            acquiredVideoStream = await navigator.mediaDevices.getUserMedia({
              video: {
                deviceId: { exact: desiredDeviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
            });
          } else {
            acquiredVideoStream = await navigator.mediaDevices.getUserMedia({
              video: {
                facingMode: { ideal: desiredFacing },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
            });
          }
        } catch {
          try {
            acquiredVideoStream = await navigator.mediaDevices.getUserMedia({
              video: options?.facingMode
                ? { facingMode: desiredFacing }
                : true,
            });
          } catch {
            acquiredVideoStream = null;
          }
        }
      }

      if (!acquiredVideoStream) {
        const virtualCam = createVirtualCameraStream(labelName, roomCode);
        acquiredVideoStream = virtualCam.stream;
        stopVirtualCamRef.current = virtualCam.stopVirtualCamera;
        usingVirtual = true;
      }

      const newVideoTrack = acquiredVideoStream.getVideoTracks()[0];
      if (!localStreamRef.current) {
        localStreamRef.current = new MediaStream();
      }
      if (newVideoTrack) {
        newVideoTrack.enabled = true;
        if ("contentHint" in newVideoTrack) {
          try {
            newVideoTrack.contentHint = "motion";
          } catch {
            // ignore
          }
        }
        localStreamRef.current.addTrack(newVideoTrack);
        const camSettings = newVideoTrack.getSettings?.();
        if (camSettings?.deviceId && !usingVirtual) {
          setSelectedCamId(camSettings.deviceId);
        }
      }

      setCameraFacingMode(desiredFacing);
      setIsVirtualCamera(usingVirtual);
      setIsCameraOff(false);

      webrtcEngineRef.current?.updateLocalStream(getEffectiveOutboundStream());
      webrtcEngineRef.current?.updateLocalParticipantMeta({
        isCameraOff: false,
      });
      setParticipants((prev) =>
        prev.map((p) => (p.isLocal ? { ...p, isCameraOff: false } : p))
      );

      if (localVideoElRef.current) {
        localVideoElRef.current.srcObject = localStreamRef.current;
        localVideoElRef.current.muted = true;
        localVideoElRef.current.play().catch(() => {});
      }
      if (lobbyVideoElRef.current) {
        lobbyVideoElRef.current.srcObject = localStreamRef.current;
        lobbyVideoElRef.current.muted = true;
        lobbyVideoElRef.current.play().catch(() => {});
      }

      refreshMediaDevices();
      unlockAndNudgeRemoteAudio();
      setTimeout(() => unlockAndNudgeRemoteAudio(), 250);

      showToast(
        usingVirtual
          ? "Sem câmera física — Câmera Virtual ativada"
          : options?.facingMode
          ? desiredFacing === "environment"
            ? "Câmera traseira ativada"
            : "Câmera frontal ativada"
          : "Câmera ativada"
      );
    },
    [
      lobbyVideoElRef,
      localStreamRef,
      localVideoElRef,
      setCameraFacingMode,
      setIsCameraOff,
      setIsVirtualCamera,
      setParticipants,
      setSelectedCamId,
      stopVirtualCamRef,
      webrtcEngineRef,
      cameraFacingMode,
      selectedCamId,
      displayName,
      roomCode,
      getEffectiveOutboundStream,
      refreshMediaDevices,
      unlockAndNudgeRemoteAudio,
      showToast,
    ]
  );

  const handleToggleCamera = useCallback(async () => {
    if (isCameraOff) {
      await acquireCameraTrack();
    } else {
      if (stopVirtualCamRef.current) {
        stopVirtualCamRef.current();
        stopVirtualCamRef.current = null;
      }
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.stop();
        localStreamRef.current?.removeTrack(t);
      });
      setIsCameraOff(true);
      setIsVirtualCamera(false);
      webrtcEngineRef.current?.updateLocalStream(getEffectiveOutboundStream());
      webrtcEngineRef.current?.updateLocalParticipantMeta({
        isCameraOff: true,
      });
      setParticipants((prev) =>
        prev.map((p) => (p.isLocal ? { ...p, isCameraOff: true } : p))
      );
      showToast("Câmera desativada");
    }
  }, [localStreamRef, setIsCameraOff, setIsVirtualCamera, setParticipants, stopVirtualCamRef, webrtcEngineRef, isCameraOff, acquireCameraTrack, getEffectiveOutboundStream, showToast]);

  const handleFlipMobileCamera = useCallback(async () => {
    const nextFacing = cameraFacingMode === "user" ? "environment" : "user";
    await acquireCameraTrack({ facingMode: nextFacing });
  }, [cameraFacingMode, acquireCameraTrack]);

  const handleSelectMicDevice = async (deviceId: string) => {
    setSelectedMicId(deviceId);
    setOpenDeviceMenu(null);
    const ok = await acquireMicrophoneTrack(deviceId);
    if (ok) {
      setIsMuted(false);
      webrtcEngineRef.current?.updateLocalParticipantMeta({ isMuted: false });
      setParticipants((prev) =>
        prev.map((p) => (p.isLocal ? { ...p, isMuted: false } : p))
      );
      showToast("Microfone alterado");
    }
  };

  const handleSelectSpeakerDevice = (deviceId: string) => {
    setSelectedSpeakerId(deviceId);
    setOpenDeviceMenu(null);
    setAudioWakeTick((t) => t + 1);
    showToast("Saída de áudio alterada");
  };

  const handleSelectCameraDevice = async (deviceId: string) => {
    setSelectedCamId(deviceId);
    setOpenDeviceMenu(null);
    await acquireCameraTrack({ deviceId });
  };

  return {
    acquireMicrophoneTrack,
    acquireCameraTrack,
    handleToggleMic,
    handleToggleCamera,
    handleFlipMobileCamera,
    handleSelectMicDevice,
    handleSelectSpeakerDevice,
    handleSelectCameraDevice,
  };
}
