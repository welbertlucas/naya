# Auditoria das funções SECURITY DEFINER (19/10/2026)

Origem: avisos do assistente de segurança do Supabase (`authenticated_security_definer_function_executable`: 25 funções; `function_search_path_mutable`: 10; proteção contra senha vazada desligada). Auditoria **só de leitura** (consultas ao catálogo e leitura dos corpos das funções); nada foi alterado no banco.

## Resultado: sem achado que exija mudança agora

**As 25 funções expostas ao papel `authenticated`** (`access_clients`, `can_access`, `can_see_room`, `contacts_tag_apply`, `create_required_pendencies`, `delete_contact`, `has_perm`, `is_staff`, `merge_contacts`, `merge_contacts_preview`, `my_name`, `my_perms`, `nps_report`, `perm_clients`, `publish_questionnaire_draft`, `set_ai_budget`, `set_contact_tags`, `tag_archive`, `tag_create`, `tag_delete`, `tag_merge`, `tag_update`, `tags_overview`, `update_client_details`, `update_client_profile`):

- Todas têm `search_path = public` fixo. Nenhuma pode ser sequestrada por `search_path`.
- Nenhuma é executável por `anon` nem por `public` (confirmado com `has_function_privilege`).
- Todas checam permissão no corpo, ligada ao usuário (`auth.uid()`): `has_perm(empresa, permissão)` (inclui `is_staff()` da equipe Naya e o papel dono), `can_access(empresa)` ou `tag_check(empresa)` (que exige `has_perm(..., 'clientes')`). As funções que recebem o id de um contato ou de um questionário derivam a empresa da própria linha e checam a permissão dessa empresa (`delete_contact` exige `excluir_contatos`; `merge_contacts`, `clientes`; `set_ai_budget` e `update_client_*`, `configuracoes`; `publish_questionnaire_draft`, `questionarios`).
- As funções de etiqueta (`tag_*`, `contacts_tag_apply`) não tinham a palavra-chave de checagem no corpo porque delegam a `tag_check`; as ações filtram sempre por `client_id = target`.
- `nps_report` filtra por `client_id = target` e por `can_access`/`has_perm` em todas as consultas lidas (5 filtros por empresa, 3 checagens de acesso).
- Auxiliares internas (`tag_check`, `tag_blockers`, `tag_usage`, `merge_contacts_core`, `contact_merge_scan`) são `SECURITY DEFINER` mas NÃO executáveis por `authenticated` nem `anon`: só são chamadas por dentro das funções acima.

O aviso do assistente é, portanto, esperado: são RPCs de propósito, protegidas por permissão. Isso segue o desenho da F03 (revoke de funções).

**As 10 funções com `search_path` mutável** NÃO são `SECURITY DEFINER` (rodam com a permissão de quem chama): 4 gatilhos que nem `authenticated` executa (`add_tenant_keys`, `conversations_closed_at`, `messages_keep_status`, `pending_actions_transition`); 3 gatilhos de questionário e as auxiliares puras `last_position`, `tag_key` e `try_uuid` (executáveis por `anon`, sem acesso a dados de empresas). Risco baixo. Corrigir é higiene (fixar `search_path = public` em cada uma), numa migration futura sem pressa.

## Pendências (nenhuma urgente)

1. **Proteção contra senhas vazadas** (Supabase Auth): desligada. Até onde se sabe, é recurso de plano pago; não verificado no painel. Reavaliar junto com a decisão do Supabase Pro.
2. **Higiene:** fixar `search_path` nas 10 funções acima, em migration revisada, quando houver uma migration de limpeza.
3. **Tabelas com RLS e sem política** (`secrets`, `worker_heartbeats`, `inbound_failures`, `email_quota_usage`): provavelmente intencional (acesso só pelo servidor, sem política = ninguém de fora lê). Confirmar com o dono e anotar.
4. **Desempenho** (não é segurança): 230 avisos de políticas permissivas múltiplas, 13 de `auth_rls_initplan`, 186 chaves estrangeiras sem índice, 7 índices sem uso. Ver `docs/PERFORMANCE.md` antes de agir.

## Módulos por empresa (migration 20261214000004)

Funções novas, todas `SECURITY DEFINER` com `search_path = public` fixo. A distinção entre servidor e app **não depende de `auth.uid()` ser nulo**: depende de quem tem `EXECUTE`. Nenhuma é executável por `anon` nem por `public`.

| Função | Quem executa | O que faz |
|---|---|---|
| `module_state(empresa, módulo)`, `module_allowed(empresa, módulo)` | só `service_role` (e o dono das funções: gatilhos `SECURITY DEFINER` e pg_cron) | Decisão interna: respeita `clients.module_enforcement` (`off` e `shadow` nunca bloqueiam; `on` bloqueia módulo desabilitado ou com `valid_until <= now()`; linha ausente = habilitado). Não olha quem chama |
| `module_gate(empresa, módulo, contexto)` | só `service_role` | Igual a `module_allowed`, e em `shadow` registra o bloqueio hipotético em `client_module_events` (no máximo 1 por empresa, módulo e contexto a cada hora). Única função da família que escreve (`VOLATILE`) |
| `can_use_module(empresa, módulo)`, `disabled_modules(empresa)` | só `authenticated` (revogadas de `service_role` de propósito) | Consulta pelo app. Membro da empresa ou equipe Naya recebem a resposta real; qualquer outra pessoa recebe sempre `false` / lista vazia (não revela o estado de empresa alheia). O servidor não as usa: sem `auth.uid()` elas seriam sempre "não"/vazia, e uma lista vazia lida como "nada desligado" seria fail-open |
| `client_modules_audit()` (gatilho `BEFORE INSERT OR UPDATE` em `client_modules`) | só `service_role` | Carimba `updated_at`/`updated_by` e grava em `client_module_events` quem ligou, desligou ou mudou o vencimento, qualquer que seja o caminho da escrita. Não audita `DELETE` (a exclusão da empresa apaga tudo em cascata) |
| `client_modules_defaults()` (gatilho `AFTER INSERT` em `clients`) | só `service_role` | Empresa nova ganha a linha `agenda` habilitada |
| `automation_runs_module_guard()` (gatilho `BEFORE INSERT` em `automation_runs`, migration 20261214000005) | só `service_role` | Com a Agenda desligada (enforcement on), tarefa que depende da Agenda entra como `cancelado` com `reason = 'modulo_desligado'`; em `shadow` registra via `module_gate`. Usa `module_state`/`module_gate`; não depende de quem escreve |

Tabelas: `client_modules` (todo membro lê a própria empresa; só a equipe Naya escreve) e `client_module_events` (equipe Naya e quem tem Configurações leem; **nenhum papel do app escreve**: o `INSERT/UPDATE/DELETE/TRUNCATE` foi revogado de `authenticated` e `anon`, e só os gatilhos e `module_gate` gravam). O padrão do Supabase concede tudo a `anon` e `authenticated` em tabela nova, inclusive `TRUNCATE`, que a RLS não cobre; por isso as duas tabelas têm `revoke all` e concessões explícitas mínimas.

Limitação conhecida: quem usa a chave `service_role` ou o papel dono do banco é confiável por definição (é assim em todo o projeto). Quem tem sessão `authenticated` não consegue chamar as funções internas.

Reexecutar esta auditoria a cada migration que crie função `SECURITY DEFINER` (a checagem de permissão no corpo e o `search_path` fixo são o padrão a manter).
