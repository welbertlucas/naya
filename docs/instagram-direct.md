# Instagram Direct (API oficial da Meta)

Produto: **Instagram API with Instagram Login** (login do Instagram, sem Página do Facebook, sem conta de anúncios). Permissões: `instagram_business_basic` e `instagram_business_manage_messages`. Webhook: campo `messages`.

## Variáveis (Vercel, só o dono cadastra: `npx vercel env add`)
- `INSTAGRAM_APP_ID` e `INSTAGRAM_APP_SECRET`: em Meta for Developers → app → Instagram → "API setup with Instagram login" → "Instagram App ID" / "Instagram App Secret". São diferentes do ID/chave do app principal e do `META_APP_SECRET` do WhatsApp.
- `NEXT_PUBLIC_SITE_URL` (já existe) forma a URL de retorno do login.

## Meta for Developers (uma vez)
1. App tipo Empresa → adicionar o produto **Instagram** → "API setup with Instagram login".
2. Em "Set up Instagram business login" → URL de redirecionamento válida: `<SITE>/api/instagram/callback`.
3. Em "Configure webhooks": URL de callback `<SITE>/api/webhooks/instagram`; token de verificação = o mostrado em Configurações → Canais → Instagram (aparece sempre no cartão do Instagram; é derivado de `NAYA_LINK_SECRET`/`NAYA_SECRET`). Assinar o campo `messages`.
4. Modo desenvolvimento: adicionar a conta Instagram de teste em Funções do app → Instagram testers e aceitá-la no Instagram (Configurações → Apps e sites).

## Regras da Meta que o código respeita
- Só se responde depois que o cliente escreveu. **Até 24 h** (contadas da última mensagem recebida, limite exclusivo): IA, automações e atendente. **De 24 h a 7 dias**: só o atendente, escrevendo no painel, com a tag `human_agent` (nunca IA, automação, campanha ou promoção); a decisão é do servidor (`deliverToChannel`, opção `humanAgent` que só as 2 ações do painel passam). **Depois de 7 dias**: bloqueado, com aviso na tela; o cliente precisa escrever de novo. A tela da conversa mostra o estado da janela e esconde a caixa de resposta quando fechada.
- **Tag `human_agent` — formato NÃO confirmado:** a documentação do Instagram Login só diz "tag the response" e não traz o JSON. Usei `messaging_type: "MESSAGE_TAG"` + `tag: "HUMAN_AGENT"` (formato da Messenger Platform / Instagram Messaging com login do Facebook), isolado em `HUMAN_AGENT_FIELDS` (`instagram.ts`). Validar no teste real. Exige o recurso **Human Agent** aprovado no App Review; sem ele a Meta recusa e a equipe vê o erro.
- O prazo usa a hora em que a Naya gravou a mensagem do cliente (chegada do webhook), que pode ser um pouco posterior à da Meta se houve reenvio.
- Fora da janela padrão sem a tag a Meta recusa (código 10, subcódigo 2534022, a confirmar) e a Naya manda a conversa para a equipe.
- Texto: no máximo **1000 bytes** por mensagem (a Naya divide). Saída: texto e imagem por URL. Entrada: texto, imagem, áudio (baixado dos servidores da Meta); vídeo/compartilhamento/reel chegam como "arquivo".
- Token de 60 dias, renovado pelo webhook quando faltam menos de 20 dias (precisa de mais de 24 h de vida). Conta sem mensagens por mais de 60 dias precisa reconectar.
- Clientes externos (contas que não são suas): **Acesso Avançado** + App Review (Tech Provider) + verificação de empresa. Sua própria conta: Acesso Padrão, sem revisão.
