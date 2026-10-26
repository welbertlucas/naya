# Plano de aplicação em produção: tabelas `integration_endpoints` e `integration_events` (migration `20261214000018_integracoes_avisos.sql`)

**Status: rascunho para revisão do dono, 26/10/2026. NADA aplicado em produção.** A migration e o código estão no PR da fatia 1 do gatilho por webhook (`docs/DESENHO_GATILHO_WEBHOOK.md`). **Esta fatia só RECEBE e REGISTRA avisos: nenhuma mensagem é enviada a ninguém.** O código tolera a ausência das tabelas (a tela diz "ainda não estão disponíveis" e o endereço de avisos responde 401), então pode ir ao ar antes da migration. Aplicar a migration exige autorização expressa do dono.

## 1. O que muda
- **Duas tabelas novas**, com RLS ligada e **uma policy de leitura cada** (`ver`: equipe Naya e quem tem a permissão `configuracoes`). **Nenhuma policy de escrita para `authenticated`, de propósito:** só o servidor grava (ninguém cria aviso falso nem muda a chave pela API).
  - `integration_endpoints`: uma integração da empresa (nome, situação, limite por minuto, domínios de link permitidos). **A chave de assinatura não fica aqui:** fica cifrada (AES-256-GCM com `NAYA_SECRET`) em `public.secrets` (`owner_kind = 'integration'`, tabela que já existe).
  - `integration_events`: cada aviso recebido (tipo, identificador único, situação, motivo, contato achado, conteúdo). **O telefone e o e-mail do aviso não são guardados:** só os 4 últimos dígitos do telefone, o nome e a ligação com o contato (se o número é de um contato conhecido).
- **Nenhuma tabela, função, view, policy ou privilégio existente é alterado.** A convenção do projeto (`select public.add_tenant_keys();`) cria só as restrições novas (`integration_endpoints_tenant_key` e as ligações de mesma empresa); em `contacts` a restrição `contacts_tenant_key` **já existe**.
- **Código junto** (vai pelo deploy normal, antes da migration): endereço `POST /api/integracoes/<id>/avisos` (fora da proteção de login em `src/proxy.ts`, autenticado só pela assinatura HMAC-SHA256 com a data), tela Configurações > Integrações, aviso de teste.
- Arquivo: `supabase/migrations/20261214000018_integracoes_avisos.sql` (53 linhas), `md5` **`2f8d076dd29c92e25d587008c1fbef61`**. Rollback: `supabase/rollbacks/20261214000018_integracoes_avisos.down.sql` (`drop table` nas duas e apaga as chaves de integração em `secrets`), `md5` `52aeb3dcae7f9d97b84f37598a86ee53`.
- Testes: `tests/unit/integracoes-avisos.test.ts` (24: assinatura, validação, recebimento) e `tests/integration/integracoes-avisos.test.ts` (12: leitura, isolamento, escrita só pelo servidor, integridade, mesma empresa, exclusão de contato, rollback).

## 2. Estado de produção hoje (leitura de 26/10/2026, somente leitura)
| Item | Valor |
|---|---|
| Migrations aplicadas | **115** |
| Policies (todas as schemas) | **199**; `md5` da lista de nomes `0a5526d6a91761bf5efdd55fd43ce35b` |
| Tabelas em `public` | **96**, todas com RLS ligada |
| Funções em `public` | `md5` `9ce5d9ca23b0cc7191f15465186a4eea` |
| `md5` do ACL das tabelas de `public` | `de4c42dbc17106a57fa92e9fb64bc6a4` |
| `integration_endpoints` e `integration_events` | **não existem** |
| Chaves de integração em `secrets` | 0 |
| Privilégios padrão do `postgres` em `public` | `authenticated=arwdxtm`, `service_role=arwdDxtm`, **sem `anon` e sem TRUNCATE** |

## 3. Antes de aplicar (pré-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| P1 | `main` com CI verde e o deploy do código **no ar** | sim |
| P2 | As duas tabelas | não existem |
| P3 | Migrations | 115 |
| P4 | Policies (contagem e `md5`) | 199 e `0a5526d6…` |
| P5 | `md5` das funções | `9ce5d9ca…` |
| P6 | `md5` do ACL das tabelas | `de4c42db…` |
| P7 | Avisos de segurança do Supabase | 4 + 10 + 27 + 1 |
| P8 | `md5` do arquivo da migration na `main` | `2f8d076dd29c92e25d587008c1fbef61` |
| P9 | Variáveis de produção: `NAYA_SECRET` (cifra a chave) e `NEXT_PUBLIC_SITE_URL` (monta o endereço mostrado na tela) | definidas |

**Parar se:** qualquer número diferente do esperado, ou deploy em andamento.

## 4. Aplicação
Uma chamada `apply_migration` com o SQL **exato** do arquivo da `main` (conferido o `md5` da P8), nome `integracoes_avisos`. Transacional. Cria duas tabelas vazias, sem bloqueio relevante e sem efeito sobre o tráfego.

## 5. Depois de aplicar (pós-validação, somente leitura)
| # | Conferir | Esperado |
|---|---|---|
| V1 | As duas tabelas existem, com RLS ligada e **0 linhas** | sim |
| V2 | Policies de cada tabela | **1** cada: `ver` (`SELECT`), para `authenticated`, permissiva; **nenhuma de escrita** |
| V3 | Policies no total e migrations | **201** e **116** |
| V4 | Tabelas em `public` e com RLS | **98** e **98** |
| V5 | Privilégios das tabelas novas | `authenticated=arwdxtm`, `service_role=arwdDxtm`, **sem `anon`, sem TRUNCATE** |
| V6 | `md5` das funções e do ACL **das outras tabelas** (excluindo as duas novas) | **iguais** a P5 e ao ACL de P6 sem as novas |
| V7 | Restrições e índices | `integration_events_unico_idx` (único: integração + identificador), os `check` (tipo, situação, final do telefone com 4 dígitos, conteúdo objeto de até 16 mil caracteres), `integration_endpoints_tenant_key`, `integration_events_endpoint_id_fkey_tenant` e `integration_events_contact_id_fkey_tenant` (mesma empresa) |
| V8 | Avisos de segurança | **iguais** (4 + 10 + 27 + 1) |
| V9 | Simulação em transação desfeita (`set local role authenticated`): **dono** lê; **INSERT, UPDATE e DELETE são recusados** (RLS ou 0 linhas), inclusive para o dono | sim |
| V10 | Tabelas continuam com 0 linhas; logs sem erro novo; `POST` sem assinatura em `/api/integracoes/<id>/avisos` responde **401** (e não redireciona para o login) | sim |

> V9 inclui escritas **desfeitas e esperadas como recusadas**; precisa de autorização para o classificador do modo automático não bloquear.

## 6. Fumaça (precisa do dono; eu não entro com senha)
1. Em Configurações > Integrações, **criar uma integração** de teste: o endereço e a **chave aparecem uma vez** (copiar).
2. **Enviar aviso de teste** pelo botão: deve aparecer na lista "Avisos recebidos" como "Aviso personalizado, Registrado, Teste", com a nota "Nenhuma mensagem foi enviada".
3. (Opcional, para quem integra) enviar um aviso assinado de verdade com o exemplo da própria tela e conferir: contato desconhecido, contato descadastrado, repetido (200 "duplicado"), assinatura errada (401). Já foi feito no ambiente local.
4. **Pausar** a integração e conferir que o aviso é recusado (401); **trocar a chave** e conferir que a antiga deixa de valer.
5. **Remover** a integração de teste (apaga a chave e os avisos).

## 7. Rollback
`supabase/rollbacks/20261214000018_integracoes_avisos.down.sql`, testado no teste de integração. **Apaga os avisos, as integrações e as chaves de integração.** Antes, ver quantas há e exportar o que importar. **Depois do rollback o app continua funcionando:** a tela volta a dizer que não está disponível e o endereço de avisos responde 401. Conferir: `md5` das funções e do ACL iguais a P5 e P6, **199 policies e 96 tabelas**. O registro da migration continua no histórico (116); só se remove à mão, com autorização expressa.

## 8. Riscos e limites
- **Baixo.** Tabelas novas, vazias; nada existente alterado; nenhum envio de mensagem; o código tolera a ausência das tabelas.
- **Superfície nova na internet:** o endereço `/api/integracoes/<id>/avisos` aceita `POST` sem login. Defesas: assinatura HMAC com a data (recusa fora de 5 minutos), chave por integração (cifrada, mostrada uma vez, com troca), mesma resposta 401 para qualquer falha (não revela o que existe), limite de tamanho (64 KB) e de avisos por minuto, o mesmo aviso nunca é tratado duas vezes, aviso só se liga a contato e integração da mesma empresa.
- **Chave vazada:** quem a tiver consegue registrar avisos falsos (não envia nada nesta fatia). A empresa pausa a integração ou troca a chave a qualquer momento.
- **Dados pessoais:** o aviso guarda o nome e os dados que a integração mandar (valor, vencimento, plano, link), sem o telefone nem o e-mail inteiros. A política de privacidade já descreve a Naya como operadora; **o conteúdo dos avisos é responsabilidade da empresa**.
- **Não verificado em produção:** a tela com o login e a chamada assinada vinda de um sistema real. Ambas entram na fumaça.
- Esta aplicação **não liga nenhum envio** (isso é a fatia 2, com aprovação de cada mensagem) nem cadastra integração por conta própria.

## 9. O que precisa da sua autorização
1. **Aplicar a migration** (seção 4), depois da pré-validação.
2. A **simulação V9** (escritas desfeitas e recusadas).
3. A **fumaça** (a parte com login é sua).
