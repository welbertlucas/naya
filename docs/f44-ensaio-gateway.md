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

## Resultado do ensaio (06/10/2026)

**F44 — Gateway de Ensaio WhatsApp: VALIDADO.**

| Teste | Resultado |
|---|---|
| 6.1 Texto e FAQ | PASSOU |
| 6.2 Outro telefone / isolamento | PASSOU |
| 6.3 Deduplicação | PASSOU |
| 6.4 Eventos ignorados | PASSOU, exceto 6.4d, que ficou inconclusivo no teste real e foi coberto apenas por teste automático |
| 6.5.1 Informação existente: preço | PASSOU |
| 6.5.2 Informação existente: política de cancelamento/remarcação | PASSOU após correção |
| 6.5.3 Busca por documento | Fora do escopo — funcionalidade removida |
| 6.5.4 Informação inexistente + IA real + transferência + brain_pending | PASSOU após correção |

### Evidências
- Fluxo real WhatsApp → Evolution → receptor → Naya validado.
- 6.5.4 validado em produção com IA real.
- Transferência para humano e brain_pending sem_resposta validados.
- Isolamento por empresa e deduplicação validados.
- Estado publicado: 785 testes unitários e 368 testes de integração passando; build, ESLint e TypeScript passando; npm run verify com exit 0.
- Implementação publicada a partir do PR #15 / commit 1736386.

### Correções feitas durante o ensaio
- 6.5.2: pergunta sobre política/prazo de cancelamento sem verbo de ação não entra mais no fluxo de cancelamento/remarcação.
- 6.5.4: termos críticos como cripto, cheque e carteiras digitais não são tratados como consulta de Pix por semelhança textual.

### Fora de escopo / pós-F44
- Personalização das mensagens de transferência.
- QR Code de conexão do WhatsApp dentro da Naya.
- NAYA_SECRET do ambiente local.
- Qualquer melhoria não necessária ao F44.

### Envio de texto pelo gateway (ensaio2, 06/10/2026)
Validado o caminho Naya → `GatewayDriver.sendText()` → Evolution → WhatsApp, pela resposta da equipe no painel (sem rota, script nem UI nova; sem IA).
- Data: 06/10/2026, 22:50 em Brasília (07/10 01:50 UTC). A mensagem chegou no WhatsApp de destino.
- Persistência: mensagem 2391, `out` / `equipe` / `texto`, `delivery_status = enviada`, sem erro de entrega.
- `external_id` com prefixo `evolution:`; nenhum `external_id` duplicado.
- `ai_usage = 0` nas 2 horas do teste: nenhuma IA acionada.
- Conversa em `humano`, com responsável; `last_message_at` igual ao horário do envio.
- Testes automáticos: `tests/unit/f44-envio-gateway-ponta.test.ts`.

**Pendência descoberta (não corrigida nesta fatia):** na `ensaio2`, `gateway_instances.status = conectado` e `channels.status = desconectado`.
O envio depende só de `channels.status` (`deliverToChannel` devolve `null` se não for `conectado`; a mensagem fica só no painel, sem `external_id`).
O teste real só foi possível depois da correção manual de `channels.status`. Nenhuma rotina sincroniza os dois estados.
A correção definitiva fica para `connection.update`/monitoramento (F47).

### Pendências
- A limpeza dos dados do ensaio ainda está pendente.
- T3, T5, T8, T11, monitor e D08 continuam pendentes, conforme o backlog oficial (`docs/FALTA.md`, item F44).
