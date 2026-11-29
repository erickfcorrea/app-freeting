<div align="center">
  <img src="public/freeting-logo.svg" alt="FREETING" width="480" />

  <br />

[![MIT License](https://img.shields.io/badge/License-MIT-D4AF37?style=flat-square)](LICENSE)
[![Hosted on Vercel](https://img.shields.io/badge/Hosted%20on-Vercel-000000?style=flat-square&logo=vercel)](https://freeting.vercel.app)
[![LGPD Compliant](https://img.shields.io/badge/LGPD-Lei%2013.709%2F2018-0B57D0?style=flat-square)](SECURITY.md)
[![Contributing](https://img.shields.io/badge/PRs-Welcome-10B981?style=flat-square)](CONTRIBUTING.md)

</div>

# FREETING — Videoconferências & Gravações Sem Limites

O **FREETING** é uma plataforma moderna de videoconferência, chamadas P2P, agendamento semanal e gravação contínua no navegador, construída para oferecer **reuniões 100% gratuitas, sem exigência de conta/login e sem limite de tempo** em Desktop e Mobile (PWA).

🔗 **Domínio Oficial (Vercel Edge — São Paulo `gru1`):** [https://freeting.vercel.app](https://freeting.vercel.app)

---

## Principais Funcionalidades

- **Duração de Reunião 100% Ilimitada**: Chamadas individuais ou em grupo sem corte de 60 minutos.
- **Gravador Nativo Ilimitado (`UnlimitedRecorderEngine`)**: Gravação contínua de vídeo e áudio mixado (`MediaRecorder` + `AudioContext` + `IndexedDB` em blocos de 1s) salva localmente no navegador com reprodutor integrado e download imediato em `.webm` / `.mp4`.
- **Sinalização e Streaming WebRTC 100% Próprios (`api-freeting`)**: Conexão direta P2P (`RTCPeerConnection` W3C, `DTLS-SRTP`) coordenada pelo backend próprio [`api-freeting`](https://github.com/erickfcorrea/api-freeting) via WebSocket (`/ws`) e HTTP fallback (`/api/signaling`), sem APIs do Google ou brokers terceiros.
- **Conformidade Nativa com a LGPD (Lei nº 13.709/2018)**:
  - **Minimização de Dados (Art. 6º, III)**: Sem coleta de cadastro obrigatório, CPF, telefone ou e-mail.
  - **DLP e Mascaramento Automático (Art. 5º, II e Art. 46)**: Proteção em tempo real que mascara CPFs, e-mails e telefones digitados no chat ou falados na transcrição (`src/domain/lgpdCompliance.ts`).
  - **Direitos do Titular (Art. 18)**: Central de Privacidade integrada com exportação de portabilidade em JSON e eliminação instantânea de todos os dados e gravações locais.
  - **Segurança & Ocultação de IP (Art. 46 & OWASP)**: Cabeçalhos CSP/HSTS estritos, códigos CSPRNG (`crypto.getRandomValues`) e modo opcional Relay TURN para anonimizar o endereço IP na chamada.
- **Legendas ao Vivo em Português (`CC`) & Exportação de Ata**: Transcrição em tempo real via Web Speech API do navegador e exportação direta do histórico de chat e transcrição em Markdown (`.md`).
- **Experiência Mobile-First & PWA Instalável**:
  - Layout adaptativo `100dvh` com suporte a `safe-area-inset` (iOS/Android), barra inferior ergonômica na zona do polegar, gavetas _Bottom Sheet_ deslizantes, grade retrato 50/50 e compartilhamento nativo via Web Share API (WhatsApp, Telegram, SMS).
- **Design Moderno & Acessibilidade (WCAG 2.2 AA/AAA)**:
  - Alternância entre **Modo Claro**, **Modo Escuro Pro** e **Modo Alto Contraste (WCAG AAA)**.
  - Controle de escala tipográfica (`100%`, `110%`, `120%`), suporte a leitores de tela (`aria-live`) e atalhos globais de teclado.

---

## Atalhos de Teclado na Sala

| Atalho    | Ação                                                   |
| :-------- | :----------------------------------------------------- |
| `Alt + M` | Ativar / Desativar Microfone                           |
| `Alt + V` | Ativar / Desativar Câmera                              |
| `Alt + S` | Compartilhar / Parar Tela (Modo Anti-Espelho Infinito) |
| `Alt + R` | Iniciar / Parar Gravação                               |
| `Alt + C` | Alternar Legendas ao Vivo em Português (`CC`)          |
| `Alt + H` | Levantar / Abaixar a Mão (`✋`)                        |
| `?`       | Abrir Guia de Atalhos e Acessibilidade                 |

---

## Arquitetura Desacoplada (`freeting` + `api-freeting`)

- **Frontend (`freeting`)**: Interface Next.js 15 / React 19, captura e streaming WebRTC P2P nativo (`RTCPeerConnection`) e gravação local contínua (`MediaRecorder` + `IndexedDB`).
- **Backend ([`api-freeting`](https://github.com/erickfcorrea/api-freeting))**: Servidor Node.js 22+ independente com banco `node:sqlite` (`WAL`) para agendamentos (`/api/meetings`) e hub próprio de sinalização WebRTC (`/ws` + `/api/signaling/*`).

## Como Executar Localmente

1. Inicie o backend `api-freeting` na porta `4000` (veja o repositório `api-freeting`).
2. Configure `.env.local` (opcional em dev, padrão `http://localhost:4000`):

```env
NEXT_PUBLIC_API_URL=http://localhost:4000
```

3. Inicie o frontend:

```bash
cd freeting
npm install
npm run dev
```

Acesse `http://localhost:3000` no navegador.

---

## Licença

Distribuído sob a licença **MIT**. Consulte o arquivo [LICENSE](LICENSE) para mais informações.
