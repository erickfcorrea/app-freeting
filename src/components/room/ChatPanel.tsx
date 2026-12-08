"use client";

import type { FormEvent, RefObject } from "react";
import type { TransportMode } from "@/services/rtc/roomTypes";
import { chatBudget, truncateToUtf8Bytes } from "./transportUi";
import { Download, Paperclip } from "lucide-react";
import type { RoomChatMessage, SharedRoomFile } from "@/services/webrtcRoomEngine";

export interface ChatPanelProps {
  sharedFiles: SharedRoomFile[];
  fileUploadProgress: number | null;
  chatMessages: RoomChatMessage[];
  chatDraft: string;
  setChatDraft: (value: string) => void;
  chatFileInputRef: RefObject<HTMLInputElement | null>;
  chatEndRef: RefObject<HTMLDivElement | null>;
  handleSendChat: (e: FormEvent) => void;
  handleSelectFileP2P: (file: File) => void | Promise<void>;
  /** Em SFU o chat é cifrado e limitado a ~1400 bytes. */
  transportMode?: TransportMode;
}

/** Gaveta "Chat": mensagens e arquivos P2P da reunião. */
export function ChatPanel({
  sharedFiles,
  fileUploadProgress,
  chatMessages,
  chatDraft,
  setChatDraft,
  chatFileInputRef,
  chatEndRef,
  handleSendChat,
  handleSelectFileP2P,
  transportMode = "p2p",
}: ChatPanelProps) {
  const budget = chatBudget(chatDraft, transportMode);
  return (
    <div className="flex flex-col h-full justify-between gap-3">
      <div className="space-y-2.5 overflow-y-auto pr-1 flex-1">
        {sharedFiles.length > 0 && (
          <div className="space-y-2 pb-2 border-b border-white/10">
            <div className="text-[10px] font-bold uppercase tracking-wider text-teal-300">
              Arquivos compartilhados P2P ({sharedFiles.length})
            </div>
            {sharedFiles.map((f) => (
              <div
                key={f.id}
                className="bg-white/[0.05] ring-1 ring-white/10 rounded-xl p-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">
                    {f.fileName}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {f.senderName} ·{" "}
                    {(f.sizeBytes / 1024).toFixed(1)} KB ·{" "}
                    {f.timestamp}
                  </div>
                </div>
                <a
                  href={f.blobUrl}
                  download={f.fileName}
                  className="h-8 px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white font-bold inline-flex items-center gap-1 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Baixar</span>
                </a>
              </div>
            ))}
          </div>
        )}

        {chatMessages.map((m) => (
          <div
            key={m.id}
            className="bg-white/[0.04] ring-1 ring-white/[0.07] rounded-xl p-3"
          >
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
              <span className="font-semibold text-emerald-300">
                {m.senderName}
              </span>
              <span className="font-mono-tabular">{m.timestamp}</span>
            </div>
            <p className="text-slate-100 leading-relaxed break-words">
              {m.text}
            </p>
          </div>
        ))}
        <div ref={chatEndRef} />
      </div>
      {fileUploadProgress !== null && (
        <div className="px-3 py-1.5 rounded-lg bg-teal-500/15 text-teal-300 text-[11px] flex items-center justify-between">
          <span>Enviando arquivo P2P...</span>
          <span className="font-mono-tabular font-bold">
            {fileUploadProgress}%
          </span>
        </div>
      )}
      <form
        onSubmit={handleSendChat}
        className="flex gap-2 pt-1 shrink-0 items-center"
      >
        <input
          ref={chatFileInputRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void handleSelectFileP2P(file);
              e.target.value = "";
            }
          }}
        />
        <button
          type="button"
          onClick={() => chatFileInputRef.current?.click()}
          title="Enviar arquivo direto P2P (até 25 MB)"
          aria-label="Anexar arquivo P2P"
          className="h-11 w-11 rounded-xl bg-white/[0.06] hover:bg-white/12 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
        >
          <Paperclip className="w-4 h-4" />
        </button>
        <input
          type="text"
          value={chatDraft}
          onChange={(e) =>
            setChatDraft(
              budget.limit === null
                ? e.target.value
                : truncateToUtf8Bytes(e.target.value, budget.limit)
            )
          }
          aria-describedby={budget.showCounter ? "chat-bytes-left" : undefined}
          placeholder="Mensagem ou anexo P2P..."
          className="flex-1 bg-[#080A0F] ring-1 ring-white/15 rounded-xl px-3.5 py-2.5 text-base sm:text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
        />
        <button
          type="submit"
          className="h-11 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold shrink-0 cursor-pointer"
        >
          Enviar
        </button>
      </form>
      {budget.showCounter && budget.remaining !== null && (
        <p
          id="chat-bytes-left"
          role="status"
          aria-live="polite"
          className={`shrink-0 -mt-1 text-[11px] text-right font-mono-tabular ${
            budget.remaining <= 0 ? "text-amber-300" : "text-slate-400"
          }`}
        >
          {budget.remaining <= 0
            ? "Limite da mensagem atingido"
            : `${budget.remaining} bytes restantes`}
        </p>
      )}
    </div>
  );
}
