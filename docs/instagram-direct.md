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
- Só se responde depois que o cliente escreveu, em até **24 h**. Fora da janela a Meta recusa (código 10, subcódigo 2534022) e a Naya manda a conversa para a equipe. A tag `human_agent` (7 dias) exige o recurso "Human Agent" aprovado e NÃO está implementada.
- Texto: no máximo **1000 bytes** por mensagem (a Naya divide). Saída: texto e imagem por URL. Entrada: texto, imagem, áudio (baixado dos servidores da Meta); vídeo/compartilhamento/reel chegam como "arquivo".
- Token de 60 dias, renovado pelo webhook quando faltam menos de 20 dias (precisa de mais de 24 h de vida). Conta sem mensagens por mais de 60 dias precisa reconectar.
- Clientes externos (contas que não são suas): **Acesso Avançado** + App Review (Tech Provider) + verificação de empresa. Sua própria conta: Acesso Padrão, sem revisão.
