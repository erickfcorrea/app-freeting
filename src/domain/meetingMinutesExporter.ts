import { maskPersonalDataInText } from "./lgpdCompliance";

export interface CaptionLogEntry {
  id: string;
  speakerName: string;
  text: string;
  timestamp: string;
}

export interface ChatLogEntry {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: string;
}

/**
 * Exporta o registro real da reunião (participantes, transcrição CC e chat) em Markdown,
 * sem uso de IA e com proteção opcional DLP (LGPD).
 */
export function exportMeetingMinutesMarkdown(options: {
  roomCode: string;
  elapsedFormatted: string;
  participants: string[];
  captions: CaptionLogEntry[];
  chatMessages: ChatLogEntry[];
  lgpdMaskEnabled?: boolean;
}): string {
  const maskEnabled = options.lgpdMaskEnabled ?? true;

  const lines: string[] = [
    `# Registro de Reunião & Transcrição — FREETING`,
    ``,
    `- **Código da Sala:** \`${options.roomCode}\``,
    `- **Duração Registrada:** \`${options.elapsedFormatted}\``,
    `- **Data/Hora de Exportação:** ${new Date().toLocaleString("pt-BR")}`,
    `- **Participantes (${options.participants.length}):** ${options.participants.join(", ")}`,
    `- **Proteção LGPD (Lei nº 13.709/2018):** ${
      maskEnabled
        ? "Mascaramento automático DLP ativo (CPF, CNPJ, e-mail, telefone e cartões protegidos)"
        : "Exportação sob controle direto do usuário"
    }`,
    ``,
    `---`,
    ``,
    `## 1. Transcrição de Legendas ao Vivo (Português)`,
    ``,
  ];

  if (options.captions.length === 0) {
    lines.push(`_Nenhuma legenda capturada durante a sessão._`, ``);
  } else {
    options.captions.forEach((c) => {
      lines.push(
        `- **[${c.timestamp}] ${c.speakerName}:** ${maskPersonalDataInText(
          c.text,
          maskEnabled
        )}`
      );
    });
    lines.push(``);
  }

  lines.push(`## 2. Histórico do Chat da Reunião`);
  lines.push(``);
  if (options.chatMessages.length === 0) {
    lines.push(`_Nenhuma mensagem enviada no chat._`, ``);
  } else {
    options.chatMessages.forEach((m) => {
      lines.push(
        `- **[${m.timestamp}] ${m.senderName}:** ${maskPersonalDataInText(
          m.text,
          maskEnabled
        )}`
      );
    });
    lines.push(``);
  }

  return lines.join("\n");
}
