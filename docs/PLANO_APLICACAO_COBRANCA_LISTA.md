# Plano de aplicação em produção: lista de cobrança, parte 2a (migration `20261214000019_cobranca_lista.sql`)

**Status: rascunho para revisão do dono, 26/10/2026. NADA aplicado em produção.** A migration e o código estão no PR da parte 2a (`docs/DESENHO_DISPARO_COBRANCA.md`, decisões C1 a C10 aprovadas em 26/10/2026). **Esta parte só MONTA a lista para o dono revisar: nenhuma mensagem é enviada a ninguém.** Aplicar a migration exige autorização expressa do dono.

## 1. O que muda
- **`integration_events`**: o `check` do tipo passa a aceitar `cobranca.paga` (o sistema do negócio avisa que a cobrança foi paga e o contato sai da lista). Nada mais nessa tabela muda, além da restrição `integration_events_tenant_key` (`unique (client_id, id)`), que `add_tenant_keys()` cria para a ligação item → aviso.
- **Três tabelas novas**, com RLS ligada e **uma policy de leitura cada** (`ver`: equipe Naya e quem tem a permissão `campanhas`). **Nenhuma policy de escrita**: só o servidor grava, e o app confere que quem muda o texto ou tira alguém da lista é o dono (C7).
  - `integration_message_texts`: o texto da cobrança da empresa (20 a 1000 caracteres).
  - `dispatch_lists`: a lista em aberto (uma por empresa e tipo, por índice único parcial).
  - `dispatch_items`: um contato por lista, com o aviso mais recente, as variáveis do aviso e a situação (`incluido`, `removido_pelo_dono`, `cancelado`). Apagar o contato apaga o item (LGPD); apagar o aviso deixa o item sem ele.
- **Função `cobranca_aplicar_aviso(evento)`**: `SECURITY INVOKER`, executável **só** por `service_role` (revogada de `public`, `anon` e `authenticated`). Coloca o aviso na lista de forma atômica: a falha inclui o contato ou atualiza a linha dele, e o pagamento o cancela. Quem o dono tirou continua fora. Aviso de teste, sem contato ou de outro tipo é ignorado.
- **Quem fica de fora** por pedir para sair, por estar em atendimento (C10), por cobrança recente (C6), por link fora dos domínios ou por variável faltando **não é gravado**: é calculado na hora, na tela (e, na 2b, no envio).
- **Código junto:**
  - o recebimento de avisos chama a função depois de registrar um aviso de cobrança de contato conhecido. Se a chamada falhar, o aviso continua registrado e a resposta continua 202;
  - a tela Marketing Digital > **Cobranças** mostra a mensagem, a lista e quem ficou de fora e por quê, e o dono pode tirar e devolver contatos. **Não há botão de envio**;
  - a tela de Integrações ganha o tipo novo.
- **O código tolera a ausência da migration:**
  - a tela diz "ainda não disponível";
  - a chamada da função ausente (PGRST202/42883) é ignorada;
  - `cobranca.paga` recebe 400 com mensagem clara.
- **Arquivos:**
  - migration `supabase/migrations/20261214000019_cobranca_lista.sql` (103 linhas), `md5` **`bf8c1653778ba52db5d0cb90e6bec321`**;
  - rollback `supabase/rollbacks/20261214000019_cobranca_lista.down.sql`, `md5` `a4bfa064d3838371de14f1a548ef0934`.
- **Testes:**
  - `tests/unit/cobranca-lista.test.ts` (15): texto, variáveis, quem fica de fora, lista e recebimento → lista;
  - `tests/integration/cobranca-lista.test.ts` (17): leitura, isolamento, escrita só pelo servidor, a função, integridade, mesma empresa, exclusão de contato e rollback;
  - matriz da RLS atualizada (só as três tabelas novas entram; nenhuma célula existente mudou);
  - o teste de rollback da fatia 1 passa a descer a 2a antes.

## 2. Estado de produção hoje (leitura de 26/10/2026, somente leitura)
| Item | Valor |
|---|---|
| Migrations aplicadas | **116** (a da fatia 1 já aplicada) |
| Policies (todas as schemas) | **201**; `md5` da lista `schema.tabela.policy` ordenada: `27edd46004273897129616c20d602458` |
| Tabelas em `public` | **98**, todas com RLS ligada |
| `md5` das funções de `public` (nome, argumentos, ACL) | `5fe4d462ff51bc51e166be9cd0835dc6` |
| `md5` do ACL das tabelas de `public` | `fe02e13dcbf408d5e3c5553d4954589f` |
| Tabelas da 2a | **não existem** |
| Integrações e avisos cadastrados | **0** e **0** |
| `check` do tipo em `integration_events` | `cobranca.falhou`, `checkout.abandonado`, `aviso.personalizado` |
| `integration_events_tenant_key` | não existe |

Os `md5` acima vêm da consulta anexada ao PR. Repetir a **mesma** consulta na pré-validação.

## 3. Antes de aplicar (pré-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| P1 | `main` com CI verde e o deploy do código **no ar** | sim |
| P2 | Migrations | 116 |
| P3 | Policies (contagem e `md5`) | 201 e `27edd460…` |
| P4 | `md5` das funções e do ACL das tabelas | `5fe4d462…` e `fe02e13d…` |
| P5 | Tabelas da 2a e `integration_events_tenant_key` | não existem |
| P6 | `md5` do arquivo da migration na `main` | `bf8c1653778ba52db5d0cb90e6bec321` |
| P7 | Avisos de segurança do Supabase | anotar os números (iguais depois) |

**Parar se:** qualquer número diferente do esperado, ou deploy em andamento.

## 4. Aplicação
Uma chamada `apply_migration` com o SQL **exato** do arquivo da `main` (conferido o `md5` da P6), nome `cobranca_lista`. É transacional. A troca do `check` em `integration_events` lê a tabela, que hoje tem **0 linhas**: sem bloqueio relevante.

## 5. Depois de aplicar (pós-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| V1 | As três tabelas existem, com RLS ligada e **0 linhas** | sim |
| V2 | Policies de cada uma | **1**: `ver` (`SELECT`), para `authenticated`; nenhuma de escrita |
| V3 | Policies no total e migrations | **204** e **117** |
| V4 | Tabelas em `public` e com RLS | **101** e **101** |
| V5 | Privilégios das tabelas novas | iguais aos das outras tabelas (`authenticated` e `service_role`, **sem `anon`**, sem TRUNCATE) |
| V6 | Função `cobranca_aplicar_aviso` | `prosecdef = false`; EXECUTE só para `service_role` (e o dono) |
| V7 | `check` do tipo aceita `cobranca.paga`; `integration_events_tenant_key` existe; `dispatch_lists_aberta_idx` (único parcial) e `dispatch_items_list_id_contact_id_key` existem | sim |
| V8 | `md5` do ACL **das outras tabelas** (sem as três novas) | igual ao de P4 |
| V9 | Avisos de segurança | iguais aos de P7 |
| V10 | Simulação em transação desfeita (`set local role authenticated`): o dono lê; INSERT, UPDATE e DELETE são recusados (RLS ou 0 linhas); chamar a função dá `permission denied` | sim |

> V10 inclui escritas **desfeitas e esperadas como recusadas**; precisa de autorização para o classificador do modo automático não bloquear.

## 6. Fumaça (precisa do dono; eu não entro com senha)
1. Abrir Marketing Digital > **Cobranças**: aparece a sugestão de mensagem e a lista vazia. **Salvar a mensagem** (pode ser a sugestão).
2. Em Configurações > Integrações, cadastrar o domínio do link de pagamento numa integração de teste.
3. Enviar um aviso **assinado** `cobranca.falhou` com o telefone de um contato de teste (o seu): ele aparece em Cobranças como "Receberia", com a mensagem preenchida. Repetir com outro `id`: continua um item só, com "2 avisos".
4. **Tirar da lista** e **devolver**: o estado muda e volta.
5. Enviar `cobranca.paga` para o mesmo telefone: o item fica "Fora: pago, segundo o sistema do negócio".
6. Conferir que **nenhuma mensagem** chegou ao WhatsApp do contato de teste.
7. Remover a integração de teste.

## 7. Rollback
`supabase/rollbacks/20261214000019_cobranca_lista.down.sql`, testado no teste de integração. **Apaga as listas, os itens, o texto da cobrança e os avisos `cobranca.paga`**, porque o tipo volta a não ser aceito. Antes, contar e exportar o que importar. Depois do rollback o app continua funcionando: a tela volta a dizer que não está disponível, e `cobranca.paga` recebe 400. Conferir: 201 policies, 98 tabelas, `md5` das funções e do ACL iguais a P4. O registro da migration continua no histórico (117) e só sai à mão, com autorização expressa.

## 8. Riscos e limites
- **Baixo.** Tabelas novas e vazias; em `integration_events` muda só o `check` do tipo e entra uma restrição única; **nenhum envio de mensagem**.
- **Dados pessoais:** o item guarda as variáveis que o sistema do negócio mandou (nome, valor, vencimento, plano, link), sem telefone. A tela mostra só os 4 últimos dígitos. Leitura limitada a quem tem `campanhas` e à equipe Naya.
- **Quem lê:** a C7 diz "só o dono" para **mudar** o texto e a lista, e o app confere isso. **Ler** a lista também é permitido a quem tem `campanhas`: a mesma permissão que já dá acesso a campanhas para todos os contatos. Se o dono quiser leitura só para ele, basta trocar a policy numa próxima migration.
- **Ordem dos avisos:** se `cobranca.paga` chegar antes da `cobranca.falhou` da mesma cobrança, o contato entra na lista. O dono vê e pode tirá-lo. O envio (2b) ainda exige aprovação.
- **Não verificado em produção:** a tela com login e um aviso assinado vindo de um sistema real. Os dois entram na fumaça.

## 9. O que precisa da sua autorização
1. Mesclar o PR (o código vai ao ar antes da migration e tolera a ausência dela).
2. **Aplicar a migration** (seção 4), depois da pré-validação.
3. A **simulação V10** (escritas desfeitas e recusadas).
4. A **fumaça** (a parte com login é sua).
