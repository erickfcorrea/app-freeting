"use client";

import { X, Disc, Play, Download, FileText } from "lucide-react";
import { formatUnlimitedDuration, formatRecordingBytes, type UnlimitedRecordingSession } from "@/domain/unlimitedRecorder";
import { assembleRecordingBlobFromVault, triggerBlobDownload, getRecordingFileExtension, type StoredRecordingMeta } from "@/services/recordingVault";

export interface ActivitiesPanelProps {
  previewVideoUrl: string | null;
  setPreviewVideoUrl: (url: string | null) => void;
  recordingSession: UnlimitedRecordingSession | null;
  savedRecordings: StoredRecordingMeta[];
  handleStartUnlimitedRecording: () => void | Promise<void>;
  handleStopAndDownloadRecording: () => void | Promise<void>;
  handleExportMarkdownMinutes: () => void;
}

/** Gaveta "Gravações & Transcrição": gravar, listar gravações salvas e exportar a ata. */
export function ActivitiesPanel({
  previewVideoUrl,
  setPreviewVideoUrl,
  recordingSession,
  savedRecordings,
  handleStartUnlimitedRecording,
  handleStopAndDownloadRecording,
  handleExportMarkdownMinutes,
}: ActivitiesPanelProps) {
  return (
    <div className="space-y-3">
      <div className="bg-white/[0.04] ring-1 ring-white/10 rounded-xl p-3.5 space-y-2.5">
        <div className="font-semibold text-white flex items-center gap-1.5">
          <Disc className="w-4 h-4 text-rose-400" />
          Gravação Local Sem Limite
        </div>
        <p className="text-[11px] text-slate-300">
          Salva localmente no seu navegador sem teto de 60 minutos e com áudio mixado de todos os participantes.
        </p>
        {!recordingSession ? (
          <button
            type="button"
            onClick={handleStartUnlimitedRecording}
            className="w-full h-11 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
          >
            ● Iniciar Gravação Local
          </button>
        ) : (
          <button
            type="button"
            onClick={handleStopAndDownloadRecording}
            className="w-full h-11 rounded-xl bg-rose-400 text-slate-950 font-bold cursor-pointer"
          >
            ■ Parar e Salvar no Cofre
          </button>
        )}
      </div>

      {previewVideoUrl && (
        <div className="bg-white/[0.04] ring-1 ring-white/10 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">
              Prévia da gravação
            </span>
            <button
              type="button"
              onClick={() => setPreviewVideoUrl(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <video
            src={previewVideoUrl}
            controls
            playsInline
            className="w-full rounded-lg bg-black max-h-44"
          />
        </div>
      )}

      <button
        type="button"
        onClick={handleExportMarkdownMinutes}
        className="w-full h-11 px-4 rounded-xl bg-white/[0.06] hover:bg-white/12 ring-1 ring-white/10 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer"
      >
        <FileText className="w-4 h-4 text-emerald-400" />
        Exportar Ata e Transcrição (.MD)
      </button>

      <div className="pt-2">
        <div className="font-semibold text-slate-400 uppercase tracking-wider text-[10px] mb-2">
          Cofre Local ({savedRecordings.length})
        </div>
        {savedRecordings.map((rec) => {
          const ext = getRecordingFileExtension(rec.mimeType);
          return (
            <div
              key={rec.sessionId}
              className="bg-white/[0.04] ring-1 ring-white/[0.07] rounded-xl p-3 mb-2 flex items-center justify-between gap-2"
            >
              <div>
                <div className="font-mono-tabular font-semibold text-white">
                  {rec.roomCode}
                </div>
                <div className="font-mono-tabular text-[10px] text-slate-400">
                  {formatUnlimitedDuration(rec.durationSeconds)} ·{" "}
                  {formatRecordingBytes(rec.totalBytes)}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  title="Reproduzir gravação"
                  onClick={async () => {
                    const blob =
                      await assembleRecordingBlobFromVault(
                        rec.sessionId,
                        rec.mimeType
                      );
                    if (blob) {
                      const url = URL.createObjectURL(blob);
                      setPreviewVideoUrl(url);
                    }
                  }}
                  className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Baixar gravação"
                  onClick={async () => {
                    const blob =
                      await assembleRecordingBlobFromVault(
                        rec.sessionId,
                        rec.mimeType
                      );
                    if (blob) {
                      triggerBlobDownload(
                        blob,
                        `freeting-${rec.roomCode}-${rec.sessionId}.${ext}`
                      );
                    }
                  }}
                  className="w-9 h-9 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
