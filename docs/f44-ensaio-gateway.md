# F44: ensaio do WhatsApp pelo gateway (Evolution API)

Canal `whatsapp_gateway` = WhatsApp pela conexão NÃO oficial. O canal oficial da Meta (`whatsapp`) não muda.
Esta PR traz só o necessário para o ensaio local (Fase 1: conversa ponta a ponta). Fica para depois: tabelas de instância/aceite
(T3), cifra v2 (T2), interface de driver completa (T5), rota de produção (T8), telas, monitor, Máquinas/campanhas (Fase 2).

## Fluxo
WhatsApp → Evolution → receptor local → `POST /api/webhooks/gateway-ensaio/<channelId>` → `handleInbound` (o mesmo do Telegram)
→ contato/conversa/mensagem → tela Conversas → resposta pelo adaptador `whatsapp_gateway` → Evolution → WhatsApp.

## Proteções da rota (`src/app/api/webhooks/gateway-ensaio/[channelId]/route.ts`)
- 404 se não houver `F44_ENSAIO=1`, sem `F44_ENSAIO_CLIENT_ID` (uuid) ou `F44_ENSAIO_SECRET` (24+ caracteres), ou fora da execução local: só `VERCEL_ENV` ausente (`next dev/start` no computador) ou `development` liga; `production` e `preview` ficam bloqueados.
- Segredo no cabeçalho `x-naya-test`, comparado em tempo constante antes de qualquer consulta ao banco.
- O `client_id` vem só da linha de `channels` (id da URL + empresa de teste + tipo `whatsapp_gateway` + `settings.f44_ensaio=true`).
- O nome da instância do payload precisa ser o de `settings.f44_instance`.
- Corpo até 4 MB (limite da Vercel: 4,5 MB). Duplicadas: índice único de `messages` (id externo `evolution:<id>`).

## Variáveis (ambiente local do app; nunca em produção)
`F44_ENSAIO=1`, `F44_ENSAIO_CLIENT_ID=<id da empresa Naya.ia (Teste)>`, `F44_ENSAIO_SECRET=<o mesmo valor do cabeçalho x-naya-test do receptor>`.

## Preparar o canal (uma vez, no computador do dono)
`F44_GATEWAY_INSTANCE=ensaio1 F44_GATEWAY_INSTANCE_TOKEN="$INSTANCE_TOKEN" node --conditions=react-server scripts/f44-ensaio-preparar.mjs`
Cria/atualiza o canal da empresa de teste e grava a credencial cifrada (JSON em `secrets`, nome `bot_token`). Imprime só o `channelId`
e o endereço do webhook. Não imprime segredos.

## Modo teste (F16)
Fora de produção o modo teste continua ligado: e-mail e demais canais seguem desviados/bloqueados. Única exceção: no canal de ensaio
da empresa de teste, o envio proativo (resposta da equipe pelo painel etc.) vai ao próprio contato da conversa, se ele já escreveu ali
(`ensaioDirectDelivery`, `src/lib/f44-ensaio.ts`). A resposta direta da IA a quem escreveu já não passa pelo modo teste (F17).

## Limpeza
Apagar o canal de ensaio (em cascata: conversas e mensagens dele), os contatos criados pelo ensaio, e o restante conforme o roteiro.
Reversão da migração: SQL no cabeçalho de `supabase/migrations/20261205000001_canal_whatsapp_gateway.sql`.
