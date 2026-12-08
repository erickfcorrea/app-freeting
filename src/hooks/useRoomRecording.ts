"use client";

import { useCallback, useEffect, useState, type MutableRefObject } from "react";
import type { UnlimitedRecordingSession } from "@/domain/unlimitedRecorder";
import { saveLgpdConsent } from "@/domain/lgpdCompliance";
import {
  LiveUnlimitedMediaRecorder,
  listRecordingsFromVault,
  type StoredRecordingMeta,
} from "@/services/recordingVault";
import type { RoomCaptionEntry, RoomParticipant } from "@/services/webrtcRoomEngine";

export interface UseRoomRecordingOptions {
  /** Ref do gravador, criada pela sala (outras partes anexam áudio novo a ela). */
  recorderRef: MutableRefObject<LiveUnlimitedMediaRecorder | null>;
  roomCode: string;
  isScreenSharing: boolean;
  participants: RoomParticipant[];
  captions: RoomCaptionEntry[];
  showToast: (msg: string) => void;
  localStreamRef: MutableRefObject<MediaStream | null>;
  screenStreamRef: MutableRefObject<MediaStream | null>;
  participantsRef: MutableRefObject<RoomParticipant[]>;
  captionsRef: MutableRefObject<RoomCaptionEntry[]>;
  isScreenSharingRef: MutableRefObject<boolean>;
  /** Gravação começou: a sala avisa os participantes (transparência LGPD). */
  onStarted: () => void;
  /** Gravação terminou e foi salva; recebe o arquivo para pré-visualização. */
  onFinished: (blob: Blob) => void;
}

/**
 * Gravação local ilimitada da reunião: sessão ativa, gravador, lista do cofre local e as
 * ações de iniciar, pausar/retomar e parar (salvando e baixando o arquivo).
 */
export function useRoomRecording({
  recorderRef,
  roomCode,
  isScreenSharing,
  participants,
  captions,
  showToast,
  localStreamRef,
  screenStreamRef,
  participantsRef,
  captionsRef,
  isScreenSharingRef,
  onStarted,
  onFinished,
}: UseRoomRecordingOptions) {
  const [recordingSession, setRecordingSession] =
    useState<UnlimitedRecordingSession | null>(null);
  const [savedRecordings, setSavedRecordings] = useState<StoredRecordingMeta[]>([]);

  const refreshVault = useCallback(async () => {
    const list = await listRecordingsFromVault();
    setSavedRecordings(list);
  }, []);

  useEffect(() => {
    void refreshVault();
  }, [refreshVault]);

  const startRecording = useCallback(async () => {
    try {
      const recorder = new LiveUnlimitedMediaRecorder(roomCode, (updated) => {
        setRecordingSession({ ...updated });
      });
      recorderRef.current = recorder;

      const remotePresenter = participants.find(
        (p) => !p.isLocal && p.isScreenSharing && p.stream
      );
      const primaryStream = isScreenSharing
        ? screenStreamRef.current
        : remotePresenter?.stream || localStreamRef.current;

      await recorder.start({
        primaryVideoStream: primaryStream,
        audioStreams: [
          localStreamRef.current,
          screenStreamRef.current,
          ...participants.map((p) => p.stream),
        ],
        roomCode,
        participantNames: participants.map((p) => p.name),
        getActiveCaption: () => {
          const caps = captionsRef.current;
          return caps.length > 0
            ? `${caps[caps.length - 1].speakerName}: ${caps[caps.length - 1].text}`
            : "";
        },
        getLiveMosaicSources: () => {
          const currentPeers = participantsRef.current;
          const remoteScreen = currentPeers.find(
            (p) => !p.isLocal && p.isScreenSharing && p.stream
          );
          const activeScreen = isScreenSharingRef.current
            ? screenStreamRef.current
            : remoteScreen?.stream || null;

          return {
            screenStream: activeScreen,
            tiles: currentPeers.map((p) => ({
              id: p.id,
              name: p.name,
              stream: p.isLocal
                ? p.isCameraOff
                  ? null
                  : localStreamRef.current
                : p.isCameraOff
                  ? null
                  : p.stream || null,
              isMuted: p.isMuted,
              isSpeaking: p.isSpeaking,
              avatarColor: p.avatarColor,
            })),
          };
        },
      });
      saveLgpdConsent({ recordingConsentGranted: true });
      onStarted();
      showToast("● Gravação iniciada");
    } catch {
      showToast("Erro ao iniciar gravação neste navegador.");
    }
  }, [
    recorderRef,
    roomCode,
    isScreenSharing,
    participants,
    showToast,
    onStarted,
    localStreamRef,
    screenStreamRef,
    participantsRef,
    captionsRef,
    isScreenSharingRef,
  ]);

  const pauseResumeRecording = useCallback(() => {
    if (!recorderRef.current || !recordingSession) return;
    if (recordingSession.state === "RECORDING") {
      recorderRef.current.pause();
      showToast("Gravação pausada");
    } else if (recordingSession.state === "PAUSED") {
      recorderRef.current.resume();
      showToast("Gravação retomada");
    }
  }, [recorderRef, recordingSession, showToast]);

  const stopAndDownloadRecording = useCallback(async () => {
    if (!recorderRef.current) return;
    const { blob } = await recorderRef.current.stopAndSave({
      title: `Reunião FREETING (${roomCode})`,
      transcriptSummary: captions.map((c) => `${c.speakerName}: ${c.text}`).join(" | "),
      autoDownload: true,
    });
    recorderRef.current = null;
    setRecordingSession(null);
    await refreshVault();
    onFinished(blob);
    showToast("✓ Gravação concluída e salva!");
  }, [recorderRef, roomCode, captions, showToast, refreshVault, onFinished]);

  return {
    recordingSession,
    savedRecordings,
    refreshVault,
    startRecording,
    pauseResumeRecording,
    stopAndDownloadRecording,
  };
}
