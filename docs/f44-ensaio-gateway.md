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

**Corrigido (connection.update, 06/10/2026):** `connection.update` agora é um sinal. O webhook (depois da autenticação de sempre) consulta `connectionState` na própria instância e grava o estado CONFIRMADO, via `syncGatewayStatus` (`src/lib/gateway/connection.ts`), que escreve `gateway_instances.status` (verdade) e `channels.status` (espelho) juntos, filtrando por `client_id` + canal. A rota do QR usa a mesma função.
- `open` → `conectado`; `close` (inclusive 401) → `desconectado`; `connecting`, estado ausente ou desconhecido → não altera; `erro` nunca vem de `connection.update`. `aguardando_qr` continua do fluxo do QR e deixa o canal `desconectado`.
- Consulta ao gateway falhou: nada muda (só um erro curto no log). `connected_at` só muda na passagem para `conectado`.
- As duas gravações são dois updates em sequência (sem transação, para não precisar de migração); o próximo evento ou QR as reconverge.
- **`CONNECTION_UPDATE` na Evolution:** em 07/10/2026 só a `ensaio2` foi configurada (antes enviava só `MESSAGES_UPSERT`); agora envia `MESSAGES_UPSERT` e `CONNECTION_UPDATE`, com o cabeçalho `x-naya-gateway-secret` mantido. `scripts/f44-gateway-criar-instancia.mjs` AINDA NÃO configura o webhook de instâncias novas (pendência no F47).
- Fica para o F47: consulta periódica, monitor, alertas, falha visível na tela, `qrcode.updated`.

### T8: resposta da IA pela rota de produção (07/10/2026)
- `POST /api/webhooks/gateway` entrega ao núcleo (`handleInbound`) a mensagem do cliente só no canal com `channels.settings.ai_reply === true` (padrão: desligado; ligar por canal, começando pela `ensaio2`). Sem a flag, o comportamento é o de antes (só grava).
- Com a flag: a rota não grava antes (o núcleo grava; gravar antes o faria devolver "repetida" e não responder) e não transcreve áudio (o núcleo baixa, guarda e transcreve). `fromMe` nunca chama o núcleo.
- Eco da própria Naya: não há marca estrutural sem mexer em `core.ts` (o id só existe depois do envio, e o `reply()` grava a linha da IA depois). `ingestTeamMessage` (`src/lib/gateway/reply.ts`): id já gravado = nada a fazer; senão espera única de `ECHO_GRACE_MS` (2 s, estimada, a medir na ensaio2) e grava como equipe.
- Limites conhecidos: partes extras de respostas longas (> 4096) e texto de áudio acima da legenda (> 1024) voltam como `equipe/celular`; se a Evolution devolver o id externo nulo no envio, a linha da IA fica sem id e o eco entra como `equipe/celular` (linha duplicada); se o eco vencer a espera, a linha da IA se perde. A pausa de 120 min fica de fora e precisará distinguir o eco.
- Modo teste (F16/F17): as respostas seguem `sendReply`/`decideOutbound`; em produção, com qualquer `TEST_MODE_*`, vão ao destino de teste ou são bloqueadas.
- Testes: `tests/unit/f44-ia-gateway.test.ts`.

### Validação ao vivo do T8 e correção de idioma (07/10/2026)
Canal `ensaio2` da empresa de teste, com `channels.settings.ai_reply = true` só nesse canal. Só leituras no banco para conferir; nenhum conteúdo de mensagem além do necessário foi anotado aqui.

**Parte 1: IA generativa desligada (`chat_provider = sistema`).** Texto e áudio de entrada passaram pelo núcleo e foram respondidos pelo Cérebro/menu:
- texto: uma linha `in/contato` e uma `out/ia`, com id externo da Evolution e entrega `enviada`;
- áudio de entrada: arquivo guardado, transcrição gravada e resposta em áudio enviada só como áudio, sem texto repetido;
- nenhum `external_id` repetido no canal e nenhuma linha `equipe/celular` depois das respostas da Naya (o teste não mede a corrida do eco).

**Parte 2: Gemini como IA principal** (`gemini-3.5-flash-lite`, chave da empresa de teste cadastrada de novo no ambiente local, porque as chaves antigas não abriam neste ambiente). A IA gerou as respostas; cada mensagem gerou uma chamada `chat` com sucesso em `ai_usage`.

**Falha encontrada e corrigida** (branch `fix/ia-idioma-resposta`):
1. `23abe69`: a ordem dada à IA mandava responder em português quando o idioma não era conhecido (`detectLanguage` cai em português por padrão). Agora o português só é ordenado com palavras típicas; sem pista, a IA acompanha o idioma da última mensagem do cliente.
2. `e9b7456`: uma frase em francês depois de respostas em inglês herdava `language = en` (regra de "ok" e "3" em `decideReply`) e a IA recebia "Responda sempre em inglês". A ordem da IA agora vale só para a mensagem atual; a voz continua seguindo a conversa.
3. `5a93235`: refactor da voz e testes (comportamento igual ao anterior).

**Teste real em francês:** "Acceptez-vous les bitcoins ?" na mesma conversa que já tinha respostas em inglês. Antes da correção a IA respondeu em inglês; depois da correção respondeu em francês (uma chamada `chat` ok no Gemini). O `language` gravado na resposta continua `en` (herdado), porque só mudou o que é enviado à IA, não o que é gravado.

**Verify** em ambiente limpo: 989 testes unitários e 389 de integração, mais typecheck, lint (0 erros; 2 avisos antigos de variável não usada em `f44-ia-gateway.test.ts`) e build.

**Mecanismos de idioma (não confundir):**
- IA generativa disponível: o provedor de chat gera a resposta diretamente no idioma do cliente, sem segunda chamada de tradução.
- IA generativa indisponível: Cérebro e menu seguem o caminho existente; quando o Azure Translator está configurado, ele traduz a entrada para o português e a resposta de volta para o idioma do cliente.
- `languages = outros` é a opção que liga o uso do Translator para outros idiomas. Não é o mesmo que a IA generativa responder no idioma do cliente. No ambiente local o Translator não está configurado e a opção "Qualquer outro idioma" não aparece na tela (a escolha já salva é preservada).

**Limitações ainda conhecidas (não resolvidas):**
- Áudio em francês numa conversa que antes foi em inglês pode ser transcrito errado: o Azure Speech (API de áudio curto) usa um idioma por áudio, o do último retorno da Naya ou `pt-BR`, e a IA não corrige uma transcrição errada (visto: "Aceptive version of bitcoins.").
- A voz da resposta em idiomas fora do caminho confiável do Translator não foi validada; sem Translator a voz segue o idioma herdado da conversa ou o português.
- O pedido de resposta em áudio só é reconhecido em frases em português.
- Fast Transcription do Azure Speech com identificação automática de idioma é uma investigação futura, não parte desta correção. Não foi confirmado se aceita OGG/Opus, nem preço, cota grátis e região.
- A janela do eco (`ECHO_GRACE_MS`) continua estimada, não medida.

**Estado depois do teste:** a IA da empresa de teste foi devolvida para `chat_provider = sistema` pela tela de Configurações → IA, com `reply_mode`, `languages`, `voice_reply` e plano B (`google`) como estavam; `ai_reply` segue `true` na `ensaio2`; a chave do Gemini foi mantida.

### Pendências
- A limpeza dos dados do ensaio ainda está pendente.
- T3, T11, monitor e D08 continuam pendentes, conforme o backlog oficial (`docs/FALTA.md`, item F44). O T5 foi concluído em 06/10/2026. O T8 está implementado (seção acima), com a flag `ai_reply` desligada por padrão, e foi validado ao vivo em 07/10/2026 (seção "Validação ao vivo do T8 e correção de idioma").

#### Validação real do connection.update (ensaio2, 07/10/2026, UTC)
Sem mensagem enviada (0 chamadas de envio na Evolution) e sem alteração manual no banco; só leituras e as ações abaixo.
- 02:29:59 logout controlado (`DELETE /instance/logout/ensaio2`): HTTP 200.
- 02:30:01 a Naya recebeu e processou o webhook (200 em 673 ms, confirmação feita depois da resposta); 02:30:11 `gateway_instances.status` e `channels.status` = `desconectado`; a Evolution confirmou `close`. `connected_at` preservado.
- Reconexão pela rota de QR da Naya (`/api/gateway/<channelId>/qr`, página temporária `/f44-ensaio/qr`). Sequência observada: `desconectado` → `aguardando_qr` (instância; canal segue `desconectado`) → `conectado`.
- Foram observadas DUAS tentativas de reconexão: a primeira (conectou às 02:37:58) caiu após cerca de 37 segundos (02:38:35, `desconectado`) e a segunda (02:39:10) permaneceu conectada. A causa da primeira queda não foi apurada (sem evidência suficiente).
- Estado final: `gateway_instances.status` e `channels.status` = `conectado`, `connected_at` = 07/10 02:39:10 (posterior ao anterior, 06/10 23:53:12) e Evolution `connectionState` = `open`.
- Log filtrado só com linhas de requisição: nenhum segredo, QR, telefone nem conteúdo de mensagem.
