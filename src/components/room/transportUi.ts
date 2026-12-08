import type { TransportMode, TransportNoticeKind } from "@/services/rtc/roomTypes";

/** Sealed chat above this many UTF-8 bytes is truncated by the engine, so the UI caps it. */
export const SFU_CHAT_MAX_BYTES = 1400;
/** The remaining-bytes counter shows up only this close to the cap. */
export const CHAT_COUNTER_THRESHOLD = 200;

export const TRANSPORT_TEXTS = {
  quotaEnded:
    "Cota mensal gratuita de salas grandes esgotada. A reunião foi encerrada e volta a ficar disponível no próximo mês.",
  quotaP2p:
    "A cota gratuita de salas grandes deste mês acabou. A reunião continua no modo padrão, com qualidade reduzida.",
  e2eeUnsupported:
    "Seu navegador não suporta criptografia de ponta a ponta. Atualize-o para entrar nesta sala.",
  sfuFatal:
    "Não foi possível iniciar o modo seguro de salas grandes. A chamada foi encerrada; tente entrar novamente.",
  sfuDegraded: "Não foi possível iniciar o modo de salas grandes. A chamada segue no modo padrão.",
  e2eeActive: "Criptografia de ponta a ponta ativa",
} as const;

const encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length;
}

/** Longest prefix of `text` that fits in `maxBytes` UTF-8 bytes, never splitting a character. */
export function truncateToUtf8Bytes(text: string, maxBytes: number): string {
  if (utf8ByteLength(text) <= maxBytes) return text;
  let out = "";
  let used = 0;
  for (const ch of text) {
    const n = utf8ByteLength(ch);
    if (used + n > maxBytes) break;
    out += ch;
    used += n;
  }
  return out;
}

export interface ChatBudget {
  limit: number | null;
  remaining: number | null;
  overLimit: boolean;
  showCounter: boolean;
}

export function chatBudget(text: string, mode: TransportMode): ChatBudget {
  if (mode !== "sfu") return { limit: null, remaining: null, overLimit: false, showCounter: false };
  const remaining = SFU_CHAT_MAX_BYTES - utf8ByteLength(text);
  return {
    limit: SFU_CHAT_MAX_BYTES,
    remaining,
    overLimit: remaining < 0,
    showCounter: remaining <= CHAT_COUNTER_THRESHOLD,
  };
}

export interface NoticeUi {
  text: string;
  /** The call cannot continue: the UI runs the normal leave path. */
  endCall: boolean;
  /** Turn the UI's data-saver toggle on. */
  dataSaver: boolean;
  /** Keep a fixed banner at the top of the room. */
  banner: boolean;
}

export function describeNotice(kind: TransportNoticeKind, fatal?: boolean): NoticeUi {
  switch (kind) {
    case "quota-ended":
      return { text: TRANSPORT_TEXTS.quotaEnded, endCall: true, dataSaver: false, banner: false };
    case "quota-p2p":
      return { text: TRANSPORT_TEXTS.quotaP2p, endCall: false, dataSaver: true, banner: true };
    case "e2ee-unsupported":
      return { text: TRANSPORT_TEXTS.e2eeUnsupported, endCall: true, dataSaver: false, banner: false };
    case "sfu-unavailable":
      return {
        text: fatal ? TRANSPORT_TEXTS.sfuFatal : TRANSPORT_TEXTS.sfuDegraded,
        endCall: Boolean(fatal),
        dataSaver: false,
        banner: false,
      };
  }
}
