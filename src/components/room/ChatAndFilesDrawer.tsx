"use client";

import React, { useRef, memo } from "react";
import {
  X,
  Pin,
  Paperclip,
  Download,
  FileText,
  Send,
  ShieldCheck,
} from "lucide-react";
import { RoomChatMessage, SharedRoomFile } from "@/services/webrtcRoomEngine";

interface ChatAndFilesDrawerProps {
  messages: RoomChatMessage[];
  sharedFiles: SharedRoomFile[];
  chatInput: string;
  onChatInputChange: (val: string) => void;
  onSendMessage: (e: React.FormEvent) => void;
  onTogglePinMessage: (id: string) => void;
  onSelectFileToSend: (file: File) => void;
  fileUploadProgress: number | null;
  autoMaskEnabled: boolean;
  onClose: () => void;
  isHC?: boolean;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ChatAndFilesDrawer = memo(function ChatAndFilesDrawer({
  messages,
  sharedFiles,
  chatInput,
  onChatInputChange,
  onSendMessage,
  onTogglePinMessage,
  onSelectFileToSend,
  fileUploadProgress,
  autoMaskEnabled,
  onClose,
  isHC = false,
}: ChatAndFilesDrawerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pinnedMessage = messages.find((m) => m.isPinned);

  return (
    <aside
      aria-label="Chat e arquivos P2P da reunião"
      className={`fixed inset-x-0 bottom-0 sm:inset-y-3 sm:right-3 sm:left-auto sm:w-96 max-h-[82dvh] sm:max-h-none z-40 rounded-t-3xl sm:rounded-3xl flex flex-col shadow-2xl overflow-hidden animate-sheet-up ${
        isHC
          ? "bg-black border-2 border-yellow-400 text-yellow-300"
          : "bg-[#151A23] border border-white/10 text-slate-100"
      }`}
    >
      <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold">Mensagens & Arquivos P2P</h2>
          <p className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#14B8A6]" />
            <span>
              Transferência direta entre navegadores (até 25 MB, zero servidor)
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar chat"
          className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {pinnedMessage && (
        <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-[#0D9488]/15 border border-[#0D9488]/30 text-xs flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-bold text-[#14B8A6] flex items-center gap-1">
              <Pin className="w-3 h-3" />
              <span>Fixada · {pinnedMessage.senderName}</span>
            </div>
            <p className="truncate mt-0.5 text-slate-200">
              {pinnedMessage.text}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onTogglePinMessage(pinnedMessage.id)}
            className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
            title="Desafixar"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {sharedFiles.length > 0 && (
          <div className="space-y-2 pb-2 border-b border-white/10">
            <div className="text-[11px] font-bold uppercase tracking-wider text-teal-400">
              Arquivos compartilhados ({sharedFiles.length})
            </div>
            {sharedFiles.map((f) => (
              <div
                key={f.id}
                className="rounded-xl bg-white/5 border border-white/10 p-3 flex items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-[#0D9488]/20 text-[#14B8A6] flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">
                      {f.fileName}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {f.senderName} · {formatFileSize(f.sizeBytes)} ·{" "}
                      {f.timestamp}
                    </div>
                  </div>
                </div>
                <a
                  href={f.blobUrl}
                  download={f.fileName}
                  className="h-8 px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Baixar</span>
                </a>
              </div>
            ))}
          </div>
        )}

        {messages.length === 0 && sharedFiles.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400 space-y-1">
            <p>Nenhuma mensagem enviada ainda.</p>
            {autoMaskEnabled && (
              <p className="text-[11px] text-slate-500">
                Proteção LGPD ativa: CPFs, e-mails e telefones são mascarados.
              </p>
            )}
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className="group rounded-2xl bg-white/[0.04] px-3.5 py-2.5 text-sm"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-teal-300">
                  {msg.senderName}
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-400 font-mono">
                    {msg.timestamp}
                  </span>
                  <button
                    type="button"
                    onClick={() => onTogglePinMessage(msg.id)}
                    aria-label="Fixar mensagem"
                    className={`opacity-60 hover:opacity-100 cursor-pointer ${
                      msg.isPinned ? "text-teal-400 opacity-100" : "text-slate-400"
                    }`}
                  >
                    <Pin className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <p className="mt-1 text-xs sm:text-sm leading-relaxed break-words text-slate-100">
                {msg.text}
              </p>
            </div>
          ))
        )}
      </div>

      {fileUploadProgress !== null && (
        <div className="px-4 py-2 bg-[#0D9488]/15 text-xs text-teal-300 flex items-center justify-between">
          <span>Enviando arquivo P2P...</span>
          <span className="font-mono font-bold">{fileUploadProgress}%</span>
        </div>
      )}

      <form
        onSubmit={onSendMessage}
        className="p-3 border-t border-white/10 safe-bottom flex items-center gap-2"
      >
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onSelectFileToSend(file);
              e.target.value = "";
            }
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="Compartilhar arquivo direto P2P (até 25 MB)"
          aria-label="Compartilhar arquivo P2P"
          className="w-10 h-10 rounded-xl bg-white/8 hover:bg-white/15 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
        >
          <Paperclip className="w-4 h-4" />
        </button>
        <input
          type="text"
          value={chatInput}
          onChange={(e) => onChatInputChange(e.target.value)}
          placeholder="Enviar mensagem para todos..."
          maxLength={1500}
          className="flex-1 h-10 rounded-xl bg-white/8 border border-white/10 px-3.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-[#0D9488]"
        />
        <button
          type="submit"
          disabled={!chatInput.trim()}
          aria-label="Enviar mensagem"
          className="w-10 h-10 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </aside>
  );
});
