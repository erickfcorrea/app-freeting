<p align="center">
  <a href="https://freeting.vercel.app"><img src=".github/readme/banner.webp" alt="Freeting: videochamada no navegador, sem conta e sem limite de tempo" width="100%" /></a>
</p>

<p align="center">
  <a href="https://freeting.vercel.app"><img src="https://img.shields.io/badge/Abrir%20o%20Freeting-0F766E?style=for-the-badge" alt="Abrir o Freeting" /></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-D4AF37?style=flat-square" alt="Licença MIT" /></a>
  <img src="https://img.shields.io/badge/Next.js-15-0d1512?style=flat-square&logo=nextdotjs" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/React-19-0d1512?style=flat-square&logo=react" alt="React 19" />
  <a href="SECURITY.md"><img src="https://img.shields.io/badge/LGPD-Lei%2013.709%2F2018-0F766E?style=flat-square" alt="LGPD" /></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-bem--vindos-0F766E?style=flat-square" alt="Pull requests são bem-vindos" /></a>
</p>

# Freeting

Videoconferência que roda no navegador, no computador e no celular. Você cria a sala, manda o link e a pessoa entra. É gratuito, sem cadastro e sem limite de tempo, e a gravação fica salva no aparelho de quem grava.

## Como é

| Criar ou agendar uma reunião | Conferir câmera e microfone antes de entrar |
| :---: | :---: |
| <img src=".github/readme/inicio.webp" alt="Tela inicial, com os botões para criar uma reunião e o calendário" /> | <img src=".github/readme/entrada.webp" alt="Tela de entrada, com o nome da pessoa e os botões de câmera e microfone" /> |

<p align="center">
  <img src=".github/readme/inicio-celular.webp" alt="Tela inicial no celular" width="32%" />
  &nbsp;&nbsp;
  <img src=".github/readme/sala-celular.webp" alt="Reunião com quatro pessoas no celular" width="32%" />
</p>

<p align="center"><sub>Telas reais do app. Os nomes e as mensagens são de exemplo.</sub></p>

## Como a sala se conecta

<p align="center"><img src=".github/readme/arquitetura.webp" alt="Até 4 pessoas os navegadores se conectam direto. A partir da quinta, a mídia passa cifrada pelo LiveKit Cloud. A api-freeting só faz a sinalização." width="100%" /></p>

Até 4 pessoas, os navegadores se ligam direto. Quando entra a 5ª, a sala passa sozinha para o LiveKit e, quando volta a ter 3, retorna à conexão direta.

## Funcionalidades

- **Reuniões sem limite de tempo**, individuais ou em grupo, sem login.
- **Salas pequenas e grandes**:
  - **Até 4 pessoas:** conexão direta entre os navegadores (WebRTC P2P), sem servidor de mídia no caminho.
  - **A partir da 5ª pessoa:** a sala passa sozinha para o [LiveKit Cloud](https://livekit.io), que distribui o vídeo. Assim a sala aguenta 15 pessoas ou mais sem sobrecarregar ninguém. Quando volta a ter 3 pessoas, a sala retorna ao P2P.
  - **Qualidade adaptativa:** vídeo em alta para quem está em destaque ou apresentando e mais leve nas miniaturas. Quem está fora da tela não tem o vídeo baixado.
- **Criptografia de ponta a ponta nas salas grandes**: áudio e vídeo são cifrados no navegador antes de sair (chave trocada por ECDH P-256 + HKDF, nova chave quando alguém sai). O LiveKit só repassa pacotes cifrados.
- **Gravação local ilimitada** (`MediaRecorder` + `IndexedDB`): grava vídeo e áudio mixado em blocos, com reprodutor e download em `.webm`. Quem está na sala vê um aviso enquanto alguém grava.
- **Sala de espera, trancar a sala e controles do organizador** (silenciar, remover, aprovar entrada).
- **Chat e envio de arquivos P2P**, legendas ao vivo em português (Web Speech API) e exportação da ata em Markdown.
- **Compartilhamento de tela**, levantar a mão, reações e modo economia de dados.
- **Mobile-first e PWA instalável**, com preview do link no WhatsApp e outras redes (Open Graph).
- **Acessibilidade (WCAG 2.2)**: modo claro, escuro e alto contraste, escala de fonte, leitores de tela, foco preso nos diálogos e atalhos de teclado.

## Atalhos de teclado na sala

| Atalho    | Ação                                  |
| :-------- | :------------------------------------ |
| `Alt + M` | Ligar / desligar o microfone          |
| `Alt + V` | Ligar / desligar a câmera             |
| `Alt + S` | Compartilhar / parar a tela           |
| `Alt + R` | Iniciar / parar a gravação            |
| `Alt + C` | Ligar / desligar as legendas ao vivo  |
| `Alt + H` | Levantar / abaixar a mão              |
| `?`       | Abrir o guia de atalhos               |

## Segurança

Resumo do que protege a plataforma. Os detalhes estão em [SECURITY.md](SECURITY.md).

- **Mídia sempre cifrada:** DTLS-SRTP no P2P e criptografia de ponta a ponta nas salas grandes.
- **Cabeçalhos HTTP rígidos:** CSP com lista fechada de destinos (sem curingas), HSTS, `nosniff`, `no-referrer` e Permissions-Policy.
- **Arquivos recebidos pelo chat só podem ser baixados**, nunca abertos como página do site (evita XSS por arquivo HTML).
- **Organizador protegido:** token assinado (HMAC-SHA256, comparação em tempo constante) e chave de sessão por participante. Ninguém consegue se passar pelo organizador nem por outra pessoa.
- **Códigos de sala imprevisíveis**, gerados com `crypto.getRandomValues`.
- **Entradas validadas** contra prototype pollution, caracteres de controle e textos gigantes, com limites de tamanho em tudo.

## LGPD (Lei nº 13.709/2018)

- **Minimização:** não há cadastro, e-mail, telefone nem CPF.
- **Dados ficam no dispositivo:** gravações e histórico de chat não saem do navegador. O servidor guarda apenas os agendamentos, ligados a um identificador anônimo aleatório.
- **Ocultação automática** de CPF, CNPJ, cartão, e-mail e telefone no chat, nas legendas e nas atas (opção na sala).
- **Sem rastreamento:** nenhum analytics, cookie de terceiros nem anúncio. O limite de requisições usa um hash não reversível, e o IP não é armazenado.

## Tecnologias

- **Front-end (este repositório):** Next.js 15 / React 19, WebRTC nativo, `livekit-client` (carregado só em salas grandes) e gravação local.
- **Back-end (`api-freeting`, repositório privado):** Node.js 22, sinalização WebRTC própria (`/ws` + fallback HTTP), agendamentos em SQLite e emissão dos tokens do LiveKit.

## Como executar localmente

1. Suba o back-end `api-freeting` na porta `4000`. Ele fica em um repositório privado; sem ele, a página abre, mas as salas não conectam.
2. Opcional: crie `.env.local` (o padrão em desenvolvimento já é `http://localhost:4000`):

```env
NEXT_PUBLIC_API_URL=http://localhost:4000
```

3. Suba o front-end (Node 22 ou mais novo):

```bash
npm install
npm run dev
```

Acesse `http://localhost:3000`.

## Qualidade

A cada push, a CI do GitHub roda lint, typecheck, testes e build:

```bash
npm run lint && npm run typecheck && npm test && npm run build
```

## Licença

Distribuído sob a licença **MIT**. Veja [LICENSE](LICENSE).
