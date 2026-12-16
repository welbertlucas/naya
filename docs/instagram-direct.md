# Instagram Direct (API oficial da Meta)

Produto: **Instagram API with Instagram Login** (login do Instagram, sem Página do Facebook, sem conta de anúncios). Permissões: `instagram_business_basic` e `instagram_business_manage_messages`. Webhook: campo `messages`.

## Variáveis (Vercel, só o dono cadastra: `npx vercel env add`)
- `INSTAGRAM_APP_ID` e `INSTAGRAM_APP_SECRET`: em Meta for Developers → app → Instagram → "API setup with Instagram login" → "Instagram App ID" / "Instagram App Secret". São diferentes do ID/chave do app principal e do `META_APP_SECRET` do WhatsApp. O webhook confere a assinatura com `INSTAGRAM_APP_SECRET` **ou** `META_APP_SECRET`: a página de webhooks da Meta manda usar o App Secret de "App settings → Basic" (app principal), e a documentação não diz qual dos dois assina o Instagram. Se `META_APP_SECRET` já existe (WhatsApp), o webhook funciona com ele mesmo antes de cadastrar a outra.
- `NEXT_PUBLIC_SITE_URL` (já existe) forma a URL de retorno do login.

## Meta for Developers (uma vez)
1. App tipo Empresa → adicionar o produto **Instagram** → "API setup with Instagram login".
2. Em "Set up Instagram business login" → URL de redirecionamento válida: `<SITE>/api/instagram/callback`.
3. Em "Configure webhooks": URL de callback `<SITE>/api/webhooks/instagram`; token de verificação = o mostrado em Configurações → Canais → Instagram (aparece sempre no cartão do Instagram; é derivado de `NAYA_LINK_SECRET`/`NAYA_SECRET`). Assinar o campo `messages`.
4. Modo desenvolvimento: adicionar a conta Instagram de teste em Funções do app → Instagram testers e aceitá-la no Instagram (Configurações → Apps e sites).

## Validação real (26/10/2026)
- App Naya.ia (1043814582022404) já tinha o webhook do Instagram certo (`https://app.naya.ia.br/api/webhooks/instagram`, campo `messages` assinado), mas estava **Não publicado**, e a Meta só envia webhooks a apps publicados. Por isso nenhuma DM chegava desde a conexão de 12/10. Publicado pelo assistente no painel da Meta, com autorização do dono (requisitos já completos; reverter em Publicar → "Tirar do ar").
- Teste: DM "Oi" de outra conta para @wl.iacode (empresa interna Naya.ia Break Glass) às 22:08 UTC; webhook recebeu (assinatura aceita), a IA respondeu com o menu em 4 s e o envio voltou com `external_id` da Meta (`delivery_status` enviada).
- Confirmado assim: login, webhook, assinatura e envio dentro da janela de 24 h. Ainda **não testado**: tag `human_agent` (24 h a 7 dias) e contas de clientes (App Review).

## Quadro de status (revisão de 12/10/2026)
| Item | Situação |
| --- | --- |
| Instagram Login sem Página do Facebook e sem anúncios; permissões `instagram_business_basic` + `instagram_business_manage_messages`; envio `POST /me/messages`; troca/renovação do token de 60 dias; `subscribed_apps` | **Confirmado** na documentação oficial |
| Janela de 24 h; Human Agent existe no Instagram Login e permite resposta humana em até 7 dias; texto de até 1000 bytes | **Confirmado** na documentação oficial |
| JSON da tag (`messaging_type: MESSAGE_TAG` + `tag: HUMAN_AGENT`) no Instagram Login | **HIPÓTESE, não documentada**: validar com envio real. Não declarar validado antes disso |
| Tag funcionar em modo desenvolvimento/Acesso Padrão; código de erro de "fora da janela" (10/2534022) | **Não documentado**: testar |
| Qual App Secret assina o webhook (principal ou Instagram) | **Não documentado**: o código aceita os dois |
| Human Agent em produção; clientes externos | **Depende de App Review** (Acesso Avançado) e de credenciais/configuração feitas por você na Meta e na Vercel |

## Receber DMs de contas externas (diagnóstico de 12/10/2026)
Teste real: a conta `wl.iacode` (testadora) conectou pelo login, o webhook foi verificado pela Meta (passo 3 verde), mas uma DM enviada por outra conta **não chegou**: nenhum POST do Instagram nos registros do servidor. O código estava de pé; o aviso nunca saiu da Meta.

**O que a documentação oficial diz** ([Webhooks](https://developers.facebook.com/docs/instagram-platform/webhooks), [Visão geral](https://developers.facebook.com/docs/instagram-platform/overview), [Mensagens com Instagram Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api)):
- "Your app must be set to **Live** in the App Dashboard for Meta to send webhook notifications." A tela do webhook repete o aviso ("Seu app deve estar com o status de publicado para receber webhooks"). Enquanto o app está em **Desenvolvimento**, a Meta não manda avisos de mensagem, de ninguém.
- **Standard Access**: para contas que a própria empresa possui ou administra e que têm função no app. Não exige App Review.
- **Advanced Access**: obrigatório para atender contas de terceiros e para pessoas **sem função no app**; exige **App Review e Business Verification**. É o que torna o Naya comercial.

**Caminho mínimo, nesta ordem (tudo na Meta, nada no código):**
1. Completar o que a Meta pede para publicar (política de privacidade, categoria, ícone) e mudar o app para **Live**. Isso sozinho deve liberar os avisos das contas com função (testadoras). Não confirmado pela documentação: confirmar com um teste real.
2. Business Verification da empresa no Business Manager (exigida para o Advanced Access).
3. App Review pedindo **Advanced Access** para `instagram_business_manage_messages` (e `instagram_business_basic`), com vídeo do fluxo. O `human_agent` entra no mesmo pedido de revisão.
4. Com o Advanced Access aprovado, qualquer pessoa pode mandar DM a uma conta conectada, sem ser testadora.

**Como validar o recebimento real:** (a) com o app Live, DM de uma conta testadora; (b) depois do Advanced Access, DM de uma conta sem nenhuma função. O botão **Teste** do webhook na Meta prova só o transporte (o aviso chega e a assinatura confere); ele usa dados inventados, não cria conversa e não prova DM real.

**Logs de recebimento** (`/api/webhooks/instagram`, sem token, texto nem id completo): `aviso recebido`, `aviso recusado (401)`, `aviso válido sem mensagem para tratar`, `aviso para conta sem canal conectado`. A rota não registra nada para um aviso que a Meta nunca enviou: se esses logs não aparecem depois de uma DM, o bloqueio está na Meta.

## Falhas de envio (painel)
O motivo da recusa fica na mensagem (`payload.delivery_error`, até 300 caracteres, sem token) e aparece ao lado de "não entregue". Janela fechada e recusa definitiva da Meta: não há nova tentativa. Sem resposta da Meta, ou falha no meio de uma mensagem em partes (imagem/texto já enviados): marcada como incerta, com aviso de que pode ter sido entregue, e nunca reenviada sozinha.

## Regras da Meta que o código respeita
- Só se responde depois que o cliente escreveu. **Até 24 h** (contadas da última mensagem recebida, limite exclusivo): IA, automações e atendente. **De 24 h a 7 dias**: só o atendente, escrevendo no painel, com a tag `human_agent` (nunca IA, automação, campanha ou promoção); a decisão é do servidor (`deliverToChannel`, opção `humanAgent` que só as 2 ações do painel passam). **Depois de 7 dias**: bloqueado, com aviso na tela; o cliente precisa escrever de novo. A tela da conversa mostra o estado da janela e esconde a caixa de resposta quando fechada.
- **Tag `human_agent` — validação com a Meta (revisão de 11/10/2026):**
  - *Confirmado na documentação oficial do Instagram Login:* o recurso **Human Agent** existe nesse fluxo (tabela de recursos/permissões do Instagram Login) e permite o atendente responder com a tag `human_agent` em até 7 dias da mensagem do usuário; é recurso de App Review (Acesso Avançado); a resposta é "taguear" para sair da janela de 24 h. Fontes: [Overview, Features and permissions](https://developers.facebook.com/documentation/instagram-platform/overview), [Messaging API, Human agent experiences](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api), [App Review](https://developers.facebook.com/documentation/instagram-platform/app-review).
  - *NÃO documentado para o Instagram Login:* o JSON exato da tag. As páginas do Instagram Login dizem só "tag the response". A página da Messenger Platform ([Send a Message](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages)) define `messaging_type: MESSAGE_TAG` e a tag Human Agent, mas manda quem não tem Página do Facebook (Instagram Login) para a documentação do Instagram Login, então **não vale como prova**. Mantido o formato em `HUMAN_AGENT_FIELDS` (`instagram.ts`) como hipótese a validar; não foi inventado outro.
  - *Também não documentado:* se a tag funciona em modo desenvolvimento/Acesso Padrão antes da aprovação do Human Agent. Testar na conta própria; se a Meta recusar, o motivo aparece na mensagem no painel.
  - Código de "fora da janela": o 10/2534022 do adaptador também não é documentado para o Instagram Login (a página da Messenger cita 1545041 para a Messenger). Como o servidor bloqueia antes, isso só afeta o rótulo do erro.
- O prazo usa a hora em que a Naya gravou a mensagem do cliente (chegada do webhook), que pode ser um pouco posterior à da Meta se houve reenvio.
- Fora da janela padrão sem a tag a Meta recusa (código 10, subcódigo 2534022, a confirmar) e a Naya manda a conversa para a equipe.
- Texto: no máximo **1000 bytes** por mensagem (a Naya divide). Saída: texto e imagem por URL. Entrada: texto, imagem, áudio (baixado dos servidores da Meta); vídeo/compartilhamento/reel chegam como "arquivo".
- Token de 60 dias, renovado pelo webhook quando faltam menos de 20 dias (precisa de mais de 24 h de vida). Conta sem mensagens por mais de 60 dias precisa reconectar.
- Clientes externos (contas que não são suas): **Acesso Avançado** + App Review (Tech Provider) + e, provavelmente, verificação de empresa (confirmar no painel da Meta). Sua própria conta: Acesso Padrão, sem revisão.
