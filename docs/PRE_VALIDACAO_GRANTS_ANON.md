# Pré-validação em produção: grants de `anon` (passos 3b e 3c, PR #180)

**Executada em 23/10/2026, somente leitura.** Cada consulta passou por uma guarda mecânica (uma instrução `SELECT`/`WITH`, só relações de catálogo, nenhuma palavra de escrita ou função com efeito, literais de texto ignorados); a guarda foi testada com consultas ruins e as barrou. **Nada foi aplicado.** Projeto `naya` (`yerwdkzfxgpleoqhidrw`). Plano: `docs/PLANO_APLICACAO_GRANTS_ANON.md`.

## Resultado

| # | Verificação | Resultado |
|---|-------------|-----------|
| base | relações do `public` (tabelas, partições, views) / funções do `public` sem extensões | 93 / 137 |
| P1 | relações com algum privilégio para `anon` | **87 de 93** |
| P2 | funções executáveis por `anon` | **42 de 137** |
| V3 (antes) | funções com `EXECUTE` concedido ao `PUBLIC` | 42 (são as mesmas 42 de P2) |
| P4 | `md5` das funções executáveis por `authenticated` / por `service_role` | `482d583424e55a4e6e1a9e0b1d7d7fa0` / `fa9a867666f7d50beff67776e3a9b5e8` |
| P5 | `md5` dos privilégios de tabela (SELECT, INSERT, UPDATE, DELETE, TRUNCATE) de `authenticated` / `service_role` | `954be314382d49464b1dc1a5fcdeb5e4` / `5cd670229b8f2d0420fffdfe059265d3` |
| P6 | policies do `public`: contagem e `md5` | 164, `58c6162171f6aa30c282fce873d4a780` |
| P6 | `md5` das definições das 137 funções | `dc7d537e44fd386bf64f0bba94f466da` |
| P7 | policies do schema `storage` que citam `public.` (de 16 no total) | **0** (o risco principal está afastado) |
| P8 | privilégios padrão (`pg_default_acl`) | ver abaixo |
| P9 | migrations no histórico | 105 |
| P10 | avisos de segurança do Supabase | `rls_enabled_no_policy` 4 (INFO: `email_quota_usage`, `inbound_failures`, `secrets`, `worker_heartbeats`); `function_search_path_mutable` 10; `authenticated_security_definer_function_executable` 27; `auth_leaked_password_protection` 1 |

Os `md5` de P4 a P6 são a base de comparação da pós-validação (V4 a V6): depois da migration, devem ser **idênticos**.

## P3: o que `anon` tem hoje (base do rollback exato)

**Tabelas** (letras: r=SELECT, a=INSERT, w=UPDATE, d=DELETE, D=TRUNCATE, x=REFERENCES, t=TRIGGER):
- 85 relações com `rawdxt`;
- `contacts` com `rawxt` (sem DELETE);
- `contact_crm` (view) com `rawdDxt`;
- **sem nenhum privilégio** (já estavam fechadas): `client_module_events`, `client_modules`, `contact_deletion_log`, `gateway_instances`, `secrets`, `worker_heartbeats`.

**Funções do `public` que `anon` NÃO executa hoje (95 de 137; consulta E).** As 42 que ele executa são todas as outras. A lista abaixo inclui `is_staff`, `can_access`, `has_perm`, `my_perms`, os `claim_*`, `tag_*`, `merge_contacts*`, `delete_contact` e as funções de gatilho:

`access_clients() ; add_tenant_keys() ; appointments_confirmacao() ; appointments_custom_machines() ; appointments_falta_deteccao() ; appointments_lembrete() ; appointments_nps() ; appointments_track() ; automation_runs_module_guard() ; automation_stats(uuid,timestamp with time zone) ; automations_archive_cancels_future() ; automations_protect_managed() ; automations_validate_email_marketing() ; automations_validate_follow_up() ; automations_validate_personalizada() ; brain_documents_log() ; brain_documents_track() ; brain_items_track() ; brain_search(uuid,text,vector,integer) ; can_access(uuid) ; can_see_room(uuid) ; can_use_module(uuid,text) ; claim_automation_runs(integer) ; claim_crm_tasks(integer) ; claim_daily_summary(uuid,date) ; claim_email_marketing_runs(integer) ; client_modules_audit() ; client_modules_defaults() ; clients_confirmacao_automation() ; clients_default_email_template() ; clients_defaults() ; clients_encerramento_automation() ; clients_enforcement_audit() ; clients_falta_deteccao_automation() ; clients_follow_up_automation() ; clients_lembrete_automation() ; clients_nps_automation() ; close_reasons_defaults() ; contact_has_protected_history(uuid) ; contact_merge_scan(uuid,uuid) ; contacts_tag_apply(uuid,text,uuid[],boolean) ; contacts_tags_canonical() ; conversation_notes_author() ; conversations_closed_at() ; conversations_custom_machines() ; conversations_department() ; conversations_encerramento() ; conversations_follow_up() ; conversations_nps() ; conversations_protocol() ; create_required_pendencies(uuid,text) ; custom_machines_birthdays(timestamp with time zone) ; custom_machines_spawn(uuid,text,uuid,uuid,uuid,text) ; delete_contact(uuid) ; disabled_modules(uuid) ; email_templates_default_for(uuid) ; email_templates_guard() ; has_perm(uuid,text) ; invite_window_guard() ; is_staff() ; merge_contacts_core(uuid,uuid,text,jsonb) ; merge_contacts_preview(uuid,uuid) ; merge_contacts(uuid,uuid,jsonb) ; messages_encerramento() ; messages_keep_status() ; module_allowed(uuid,text) ; module_gate(uuid,text,text) ; module_state(uuid,text) ; my_name(uuid) ; my_perms(uuid) ; nps_report(uuid,timestamp with time zone,timestamp with time zone) ; nps_touchpoints_defaults() ; pending_actions_transition() ; perm_clients(text) ; publish_questionnaire_draft(uuid) ; referral_reward_text(text,numeric,uuid,text) ; referrals_on_appointment() ; release_email_quota() ; reserve_email_quota(integer,integer,integer) ; set_ai_budget(uuid,integer) ; set_contact_tags(uuid,text[]) ; tag_archive(uuid,uuid,boolean) ; tag_blockers(uuid,text) ; tag_check(uuid) ; tag_create(uuid,text,text,text) ; tag_delete(uuid,uuid) ; tag_merge(uuid,uuid,uuid) ; tag_update(uuid,uuid,text,text,text) ; tag_usage(uuid,text) ; tags_overview(uuid) ; team_messages_author() ; team_rooms_department() ; team_rooms_general() ; update_client_details(uuid,jsonb) ; update_client_profile(uuid,text,text,text,text)`

Para o rollback exato, devolver `EXECUTE` ao `PUBLIC` apenas nas funções que **não** estão nesta lista (as 42).

## P8: privilégios padrão relevantes
- Dono `postgres`, schema `public`: tabelas `anon=arwdxtm`, `authenticated=arwdxtm`, `service_role=arwdDxtm` (**já sem TRUNCATE** para os dois primeiros, passo 3a); funções `anon=X, authenticated=X, service_role=X`; sequências `anon=rwU` etc.
- Dono `supabase_admin`, schema `public`: tabelas, funções e sequências também concedem a `anon`. **A migration não cobre estes** (só o papel que a executa). Objetos futuros criados pelo `supabase_admin` (plataforma) continuarão nascendo com `anon`; fica registrado como limite.
- Schemas `storage`, `graphql`, `graphql_public`: fora do escopo.

## Conclusões
1. **Sem bloqueio:** P7 = 0; nenhuma policy de Storage depende de função do `public`.
2. A mudança real é menor do que o nome sugere: das 137 funções, `anon` já não executa 95; as 42 restantes e as 87 relações com privilégio são o que a migration retira.
3. Todos os valores para a pós-validação estão acima (V1 a V9). Esperado depois: P1 = 0, P2 = 0, V3 = 0, P4 e P5 e P6 idênticos, histórico = 106, avisos iguais.
