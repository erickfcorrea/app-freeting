# Política de Segurança e Privacidade — FREETING

O FREETING segue três princípios: **privacidade por padrão**, **nenhuma confiança na entrada do cliente** e **o mínimo de dados possível**. Ele foi pensado conforme a **LGPD (Lei nº 13.709/2018)** e as recomendações do **OWASP Top 10**.

---

## 1. Frontend (`freeting`)

### Cabeçalhos HTTP (`next.config.ts`)
- **Content-Security-Policy:** scripts, estilos, mídias e workers só da própria origem. `connect-src` lista um a um os destinos usados (api do FREETING e LiveKit), sem curingas. Também `object-src 'none'`, `base-uri 'self'` e `form-action 'self'`. O app só pode ser embutido por ele mesmo e pelo portfólio do autor.
- **HSTS** com `preload`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-DNS-Prefetch-Control: off` e sem `X-Powered-By`.
- **Permissions-Policy:** câmera, microfone e captura de tela só na própria origem. Geolocalização, pagamento e USB ficam bloqueados.

### Mídia e salas
- **P2P (até 4 pessoas):** áudio e vídeo cifrados com DTLS-SRTP, direto entre os navegadores.
- **Salas grandes (LiveKit):** criptografia de ponta a ponta por quadro. A chave da sala é trocada entre os navegadores por ECDH P-256 + HKDF via servidor de sinalização, que nunca vê a chave em claro. Uma chave nova é gerada quando alguém sai. Nada é transmitido antes de a chave estar instalada. O chat e as legendas também seguem cifrados.
- **Códigos de sala** gerados com `crypto.getRandomValues` (CSPRNG), o que impede adivinhar salas.
- **Sala trancada e sala de espera** são aplicadas pelo servidor, não só pela interface.

### Conteúdo de outras pessoas
- Todo texto vindo de outros participantes (nomes, chat, legendas) é renderizado pelo React, sem `innerHTML`.
- **Arquivos recebidos pelo chat** viram blobs `application/octet-stream`, e o navegador só baixa. Um arquivo HTML malicioso não consegue rodar como página do FREETING.
- Transferências de arquivo P2P ficam amarradas ao remetente, com limite de tamanho, de quantidade e de tempo parado.

---

## 2. Backend (`api-freeting`)

- **Autenticação de participantes:** cada peer recebe uma chave de sessão aleatória. Toda mensagem de sinalização é conferida contra ela, então ninguém consegue falar em nome de outro peer.
- **Organizador:** token assinado com HMAC-SHA256 (segredo gerado pelo Render) e verificado em tempo constante (`timingSafeEqual`).
- **Contra abuso e esgotamento de recursos:**
  - limite de requisições por cliente em todas as rotas, usando o IP adicionado pelo proxy, que não pode ser forjado;
  - por cliente, no máximo 30 WebSockets abertos e 40 novas conexões por minuto;
  - cada conexão é encerrada se passar de 200 mensagens em 10 s;
  - tetos de 64 KB por mensagem e por corpo HTTP, 64 pessoas por sala, 50 na sala de espera e 5.000 salas simultâneas;
  - tempos-limite contra conexões lentas de propósito (slowloris).
- **Validação:** objetos checados contra prototype pollution, textos truncados e limpos de caracteres de controle. Consultas SQL sempre parametrizadas.
- **CORS:** só os domínios do próprio FREETING. Em produção, `localhost` não é aceito.
- **Cabeçalhos:** `Content-Security-Policy: default-src 'none'`, HSTS, `nosniff`, `X-Frame-Options: DENY` e `no-referrer`.
- **Tokens do LiveKit:** curtos (15 min), sem nome nem metadados, com sala identificada por hash e sem permissão de enviar dados pelo servidor.
- **Segredos** só em variáveis de ambiente, nunca no repositório.

---

## 3. Privacidade (LGPD)

- **Minimização (Art. 6º, III):** sem cadastro, conta, e-mail, telefone ou CPF.
- **Dados no dispositivo:** gravações, chat e legendas não saem do navegador. O servidor guarda só os agendamentos, ligados a um identificador anônimo aleatório enviado por cabeçalho, nunca na URL.
- **Ocultação automática** de CPF, CNPJ, cartão, e-mail e telefone no chat, nas legendas e nas atas.
- **Sem rastreamento:** nenhum analytics, cookie de terceiros ou anúncio. O limite de requisições usa hash não reversível, e nenhum IP é armazenado.
- **Transparência:** quando alguém grava, todos na sala veem um aviso.

---

## 4. Como reportar uma vulnerabilidade

Abra um relato privado na aba **Security** deste repositório no GitHub. Ele será analisado e corrigido com prioridade.
