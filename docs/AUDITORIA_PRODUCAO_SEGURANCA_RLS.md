# Auditoria de segurança em produção: policies, grants, funções e exposição (somente leitura)

Data da coleta: 23/10/2026. Continua `docs/AVALIACAO_RLS_POR_MODULO_B3.md` e `docs/AVALIACAO_LEITURA_RLS_MODULO.md` (PRs #172 e #176), e **substitui** o que elas deixaram como "não verificado em produção" nos itens listados abaixo.
**Autorização:** introspecção estritamente somente leitura, sem consultar dados de clientes. **Nada foi alterado em produção** (nenhuma migration, DDL, grant, policy, role, secret ou variável), nenhuma função de negócio foi executada e nenhum endpoint HTTP foi chamado.
**Este documento não autoriza liberar nenhuma empresa real.**

## 1. Como a leitura foi feita e o que garante o "somente leitura"

- **Ferramenta:** o conector do Supabase (`execute_sql` e `get_advisors`) do projeto de produção.
- **Limite honesto do conector:** ele executa como o papel `postgres` (`BYPASSRLS`, não superusuário) e **sem modo somente leitura no nível do papel ou da transação** (`transaction_read_only = off`). Ou seja, o conector sozinho **não** garante somente leitura, e eu não consegui obter um papel de menor privilégio por ele.
- **Salvaguarda que usei no lugar:** antes de enviar cada consulta, uma **guarda mecânica** (script local) exigiu: uma única instrução `SELECT`/`WITH`; só relações de catálogo (`pg_policies`, `pg_class`, `pg_proc`, `pg_trigger`, `pg_roles`, `pg_extension`, `pg_namespace`, `pg_publication_tables`, `information_schema.*` e `supabase_migrations.schema_migrations`); nenhuma palavra de escrita, de controle de transação ou de função com efeito (`insert`, `update`, `delete`, `drop`, `alter`, `create`, `grant`, `revoke`, `truncate`, `copy`, `call`, `do`, `set_config`, `nextval`, `pg_sleep`, `pg_terminate_backend` e afins). A guarda foi testada com consultas ruins (escrita, tabela de negócio, `pg_sleep`, `set_config`, `nextval`, `delete` dentro de `with`), todas barradas.
- **Resultado:** as 18 consultas SQL passaram pela guarda (mais 1 chamada de avisos de segurança do próprio Supabase, que não executa SQL do usuário). Nenhuma tabela de negócio foi lida; as únicas funções executadas foram funções de catálogo (`has_*_privilege`, `pg_get_*`, `md5`, `obj_description`, `to_regnamespace`).
- **Limitação:** a garantia é **por construção e verificada mecanicamente**, não imposta pelo banco. Um papel somente leitura dedicado seria o correto para auditorias futuras.

## 2. Consultas executadas e o que cada uma revelou

| Id | Consulta (resumo) | Metadado revelado |
|---|---|---|
| Q0 | `current_user`, `transaction_read_only`, `rolbypassrls`, versão | identidade do conector (`postgres`, bypass RLS, não superusuário), modo de transação (`off`), Postgres 17.6 |
| Q1 | `pg_policies` de 16 tabelas (Agenda, módulos, indicações, contatos, vendas) | comandos, papéis e expressões `USING`/`WITH CHECK` |
| Q2 | `pg_class` das mesmas tabelas e da view | RLS ligada, forçada, dono, opções (`reloptions`) |
| Q3 | contagem de tabelas do `public` com e sem RLS | 92 com RLS, 0 sem |
| Q4 | `has_table_privilege` por papel e comando | privilégios de `anon`, `authenticated` e `service_role` |
| Q5 | views e views materializadas do `public` | existe só `contact_crm`, com `security_invoker=true` |
| Q6 | resumo das 137 funções do `public` | quantas são definer, executáveis por `anon` e `authenticated`, sem `search_path` |
| Q7 | definer executáveis por `anon` ou `authenticated` | 27 funções, todas com `search_path=public` |
| Q8 | 24 funções de leitura e de módulo | definer ou invoker e quem executa |
| Q9 | `md5` das definições de 26 funções-chave | impressão digital (sem o texto) |
| Q10 | gatilhos de `appointments`, `clients`, `automation_runs` e `client_modules` | definição e estado |
| Q11 | `pg_roles` dos papéis da API | `bypassrls`, login, configuração (timeouts) |
| Q12 | extensões, publicação Realtime, schemas e funções do GraphQL, comentário do schema | ver seção 3 |
| Q13 e Q14 | `supabase_migrations.schema_migrations` | versões e nomes (só metadado de migração) |
| Q15 a Q17 | `md5` agregado de **todas** as policies, funções e gatilhos do `public` | impressão digital por conjunto |
| `get_advisors` (segurança) | avisos do linter do Supabase | lista de avisos por tabela e função |

## 3. Resultados e classificação

Legenda: **CP** confirmado em produção; **CC** confirmado apenas em código e testes; **PR** provável; **NV** não verificado.

| # | Achado | Evidência | Classe |
|---|---|---|---|
| P1 | **RLS ligada em 92 de 92 tabelas** do `public`; nenhuma tabela com RLS forçada; todas pertencem a `postgres` | Q2, Q3 | **CP** |
| P2 | **Sem divergência** entre produção e as migrations da `main`: **164 policies, 137 funções e 52 gatilhos** têm o mesmo `md5` agregado que um banco montado só com as migrations da `main` (PGlite local) | Q15, Q16, Q17 comparadas com a execução local | **CP** (comparação por impressão digital; ver limitação) |
| P3 | **Histórico de migrations idêntico**: 104 em produção, 104 no repositório (mesmos nomes). Aplicadas: `modulos_por_empresa`, `modulos_guarda_automation_runs`, `modulos_enforcement_auditoria`. **Não aplicadas:** as migrations 7 e 8 (M1 e M2), que nem estão na `main` | Q13, Q14 | **CP** |
| P4 | **Leitura da Agenda é por empresa, não por permissão:** `appointments`, `appointment_history`, `automation_runs`, `sales` e `contacts` têm "ver" = `is_staff() OR client_id = ANY(access_clients())`; `booking_holds` e `pending_actions`, por `perm_clients('agenda')`; escrita de `appointments` por `perm_clients('agenda')` ou equipe Naya; tabelas de indicações por `perm_clients('campanhas')` | Q1 | **CP** |
| P5 | `client_modules`: escrita só da equipe Naya (`is_staff()`), leitura por empresa; `client_module_events`: leitura por `configuracoes` ou equipe, **sem policy de escrita**; `clients`: escrita só da equipe Naya | Q1, Q4 | **CP** |
| P6 | **`contact_crm` é `security_invoker=true`** (única view do `public`) | Q2, Q5 | **CP** |
| P7 | **27 funções definer executáveis por `authenticated`**: as 25 já auditadas mais `can_use_module` e `disabled_modules`; **0 executáveis por `anon`**; **0 sem `search_path`**; `module_state`, `module_allowed` e `module_gate` **não** são executáveis por `authenticated` | Q6, Q7, Q8 | **CP** |
| P8 | **42 funções invoker executáveis por `anon`**, incluindo `report_*`, `panel_*`, `service_dashboard`, `alerts`, `change_appointment` e `staff_overview`. Pelo desenho, a policy chama funções (`is_staff`, `access_clients`, `perm_clients`) que `anon` **não** executa, então a chamada de `anon` é recusada. O privilégio existe; o efeito de recusa está em teste | Q6, Q8; teste `metricas.test.ts` | privilégio **CP**; efeito de recusa **CC** |
| P9 | **Privilégios de tabela são amplos:** `anon` e `authenticated` têm `SELECT`, `INSERT`, `UPDATE`, `DELETE` e **`TRUNCATE`** nas tabelas consultadas (`appointments`, `appointment_history`, `booking_holds`, `automation_runs`, `pending_actions`, `sales`, `clients`, `business_*`, `referral*`), e na view `contact_crm`. **Exceções** (revogadas por migration): `client_modules` (`authenticated` só `S/I/U/D`, sem `anon`, sem `TRUNCATE`), `client_module_events` (`authenticated` só `SELECT`) e `contacts` (sem `DELETE` nem `TRUNCATE`) | Q4 | **CP** (privilégio) |
| P10 | **`TRUNCATE` não passa pela RLS.** A API REST padrão não tem esse verbo e não vi caminho para chegar a ele, então **não há exploração demonstrada**; mas qualquer execução de SQL com esses papéis (por exemplo, por uma falha de injeção em função) teria impacto muito maior que a RLS sugere. É falta de endurecimento, **não** divergência do repositório | Q4 | privilégio **CP**; exploração **NV** |
| P11 | **O schema `public` está exposto no REST de produção:** o linter do Supabase lista as 27 definer como executáveis "via `/rest/v1/rpc/...`" | `get_advisors` | **CP** (inferido do aviso, não de leitura de configuração) |
| P12 | **GraphQL:** os schemas `graphql` e `graphql_public` existem; `anon` e `authenticated` têm `USAGE` em `graphql_public` e `EXECUTE` em `graphql_public.graphql(...)`; porém a extensão **`pg_graphql` não está na lista de extensões** e o linter não emite nenhum aviso de `pg_graphql`. Conclusão: o endpoint GraphQL está **provavelmente inoperante**. Não executei a função para confirmar. **CONFIRMADO em 24/10/2026 (somente leitura, transação desfeita):** `graphql_public.graphql()` é o stub padrão do Supabase e, chamada como `anon` com `{ __typename }`, devolve `{"errors":[{"message":"pg_graphql extension is not enabled."}]}`; o schema `graphql` tem 0 funções e 0 objetos; `pg_graphql` segue não instalada e nenhum código do app usa GraphQL. **Item encerrado (não é pendência).** Os grants de `USAGE` e `EXECUTE` para `anon` e `authenticated` permanecem, inofensivos sem a extensão; **se alguém ativar `pg_graphql` no futuro, a exposição passa a ser a das tabelas sob RLS e esta decisão precisa ser refeita** | Q12, `get_advisors` | **PR** |
| P13 | **Realtime:** a publicação `supabase_realtime` contém só `public.team_messages` | Q12 | **CP** |
| P14 | Papéis: `service_role` com `bypassrls`; `anon` e `authenticated` sem `bypassrls`; `statement_timeout` de 3 s para `anon` e 8 s para `authenticated` | Q11 | **CP** |
| P15 | Gatilhos de `appointments` presentes e habilitados: `appointments_track`, `appointments_referrals` (**ainda a função original**, sem M2), `appointments_confirmacao`, `appointments_lembrete`, `appointments_falta_deteccao`, `appointments_nps`, `appointments_custom_machines`; `automation_runs_module_guard`; `client_modules_audit`; `clients_enforcement_audit` | Q10 | **CP** |
| P16 | **Avisos do linter (segurança):** 4 `INFO` de "RLS sem policy" (`email_quota_usage`, `inbound_failures`, `secrets`, `worker_heartbeats`: só servidor, por desenho); 10 `WARN` de `search_path` mutável (funções invoker e gatilhos, já documentadas); 27 `WARN` de definer executável por `authenticated` (já auditadas); 1 `WARN` de **proteção contra senha vazada desligada** (configuração de Auth, fora do escopo, registrada) | `get_advisors` | **CP** |
| P17 | A configuração `db-schemas` do PostgREST **não aparece** em `pg_roles.rolconfig`; a lista exata de schemas expostos só foi **inferida** pelo linter | Q11 | **NV** |

### Correção a documentos anteriores
Os documentos #172 e #176 descreveram as policies de `appointments` pela forma original (`can_access`, `has_perm`). **A forma efetiva em produção e no repositório é a otimizada** (`is_staff() OR client_id = ANY(access_clients()/perm_clients(...))`, migrations `rls_barata_lote1` a `3`). **A semântica é a mesma** (leitura por empresa; escrita por permissão); só o texto das policies difere.

## 4. Diferenças entre produção e o código versionado

- **Policies, funções, gatilhos e histórico de migrations:** **nenhuma diferença encontrada** (P2, P3).
- **Fora do que o repositório versiona** (não é divergência, é configuração do ambiente): grants padrão do Supabase (P9), extensões (`pg_graphql` ausente, P12), exposição de schemas e configuração de Auth (P16, P17).
- **Diferença entre ambiente local e produção:** `supabase/config.toml` lista `graphql_public` em `schemas`, mas em produção a extensão `pg_graphql` não está instalada (P12).

## 5. O que isto muda nas avaliações anteriores
- "Policies, grants e `reloptions` reais de produção: não verificados" → agora **confirmados em produção** (P1, P2, P4, P6, P9).
- "Exposição de API e GraphQL: não verificada" → REST **confirmado**; GraphQL **provavelmente inoperante** (P11, P12).
- O resíduo de **leitura por qualquer membro** (L1 a L4 do documento #176) agora está **confirmado em produção** pelas policies (P4).
- **Novo achado:** privilégios `TRUNCATE` e DML amplos para `anon` e `authenticated` (P9, P10).

## 6. Recomendações (sem aplicar nada)
1. **Endurecer grants** (migration futura, com autorização): revogar `TRUNCATE` e o DML de `anon` das tabelas de negócio; revogar `TRUNCATE` de `authenticated`. Exige teste do snapshot de visibilidade e rollback.
2. **Revogar `EXECUTE` de `anon`** nas 42 funções invoker que só servem a usuários logados.
3. Desligar ou remover o schema `graphql_public` se o GraphQL não é usado, ou instalar a extensão e proteger com `revoke` adequado (decisão do dono).
4. Ligar a **proteção contra senha vazada** no Auth (configuração do Supabase).
5. Usar, em auditorias futuras, um **papel somente leitura** dedicado para a introspecção.

## 7. Decisões sobre as recomendações (23/10/2026)
| Recomendação | Decisão do dono | Onde está |
|---|---|---|
| 1. Endurecer grants | autorizado o passo 3a (revogar `TRUNCATE` de `anon` e `authenticated`, também nos privilégios padrão), **aplicado em produção em 23/10/2026** (seção 9); os passos 3b e 3c (DML de `anon` e `EXECUTE` de `anon` nas 42 funções) foram autorizados depois e **aplicados em produção em 23/10/2026** (seção 10, PR #180); a varredura de uso de `anon` está em `docs/VARREDURA_USO_ANON.md` | PR #178 (mesclada) e PR #180 (mesclada) |
| 3. GraphQL | **desligar sem apagar** (revogar `USAGE` e `EXECUTE`; sem instalar a extensão) | **não foi possível por migração**: o schema `graphql_public` e a função `graphql()` pertencem ao `supabase_admin` e o papel `postgres` não consegue revogar o que ele concedeu (ver a seção 9). Já está inoperante pela ausência da `pg_graphql` |
| 5. Papel somente leitura | **opção A**: modo somente leitura no próprio conector do Supabase, configurado pelo responsável (não é algo que eu consiga ligar) | até lá vale a guarda mecânica da seção 1 |
Foram aplicados o passo 3a (seção 9) e os passos 3b e 3c (seção 10); o resto exige autorização expressa, com pré e pós-validação somente leitura e rollback à vista.

## 8. Limitações
- Impressões digitais comparam **texto de definição**; não provam comportamento (isso é papel dos testes).
- A comparação local usa PGlite (Postgres embarcado); a normalização de espaços foi aplicada nos dois lados.
- Grants de tabela não têm linha de base versionada: só as revogações explícitas das migrations (`client_modules`, `client_module_events`, `contacts`) foram conferidas.
- Nada sobre o comportamento dos endpoints HTTP foi testado (nenhuma chamada).

## 9. Aplicação em produção do passo 3a (23/10/2026)
**Autorizada expressamente pelo dono**, com o plano à vista (PR #178). Registrada em produção como a migration `grants_truncate`, versão `20261023103207`.

| Etapa | Resultado |
|---|---|
| Pré-validação (somente leitura) | 92 tabelas; `TRUNCATE` para `anon` em 85, para `authenticated` em 85, para `service_role` em 92; privilégios padrão do papel `postgres` com `TRUNCATE` para `anon` e `authenticated`; migration ainda não aplicada (104 no histórico) |
| **Ensaio desfeito** (bloco que termina em `RAISE EXCEPTION`, sem gravar nada) | `TRUNCATE`: `anon` e `authenticated` caem para 0, `service_role` fica em 92. **GraphQL: nenhum efeito** (`USAGE` e `EXECUTE` seguiram verdadeiros): o schema e a função são do `supabase_admin` e o `postgres` não consegue revogar o que ele concedeu (o `REVOKE` passa sem erro e sem efeito) |
| Decisão | tirar o bloco do GraphQL do arquivo (commit `94f7bfb` na #178) e aplicar só o `TRUNCATE`, um subconjunto do plano autorizado, em vez de registrar um desligamento que não aconteceu |
| Aplicação | `apply_migration` com o SQL idêntico ao do arquivo da #178 (`20261214000009_grants_truncate.sql`): sucesso |
| Pós-validação (somente leitura) | `TRUNCATE` para `anon` = 0, `authenticated` = 0, `service_role` = 92; privilégios padrão do `postgres` sem `TRUNCATE` para `anon` e `authenticated`; histórico com 105 migrations; **`md5` de policies (164) e de funções (137) idênticos aos de antes**; `SELECT`/`INSERT`/`UPDATE`/`DELETE` de `anon` e `authenticated` inalterados (só o `TRUNCATE` saiu); avisos de segurança do Supabase **idênticos** |
| Fumaça do app (leitura) | Dashboard, Contatos e Radar da empresa de exemplo abrem sem erro; a página pública `/agendar` responde normalmente |

**Limites do que foi feito**
- Os privilégios padrão cobrem só objetos criados pelo papel `postgres`; os do `supabase_admin` (plataforma) seguem com `TRUNCATE` no padrão.
- A view `contact_crm` mantém `TRUNCATE` na lista de privilégios de `anon` e `authenticated` (a migration só tratou tabelas); `TRUNCATE` não se aplica a view, então é cosmético.
- ~~O histórico de produção passou a ter uma migration que ainda não está na `main`~~ Resolvido: a #178 foi mesclada e repositório e produção voltaram a coincidir.
- **Rollback** (não executado): `grant truncate on all tables in schema public to anon, authenticated;` e `alter default privileges in schema public grant truncate on tables to anon, authenticated;`.

## 10. Aplicação em produção dos passos 3b e 3c (23/10/2026)
**Autorizada expressamente pelo dono**, com plano (`docs/PLANO_APLICACAO_GRANTS_ANON.md`) e pré-validação (`docs/PRE_VALIDACAO_GRANTS_ANON.md`) à vista, na PR #180. Registrada em produção como a migration `grants_anon`, versão `20261023133554`.

| Etapa | Resultado |
|---|---|
| Evidência prévia | varredura do código (`docs/VARREDURA_USO_ANON.md`) e logs da API de 24h: zero requisições `anon` a `/rest/v1` ou `/graphql` |
| Pré-validação | 87 de 93 relações com privilégio de `anon`; 42 de 137 funções executáveis por `anon` (e pelo `PUBLIC`); nenhuma policy de Storage citando funções do `public` |
| Aplicação | `apply_migration` com o SQL idêntico ao arquivo da #180 (`md5` conferido): sucesso |
| Pós-validação | `anon` com **0** relações e **0** funções; `md5` de `authenticated`/`service_role` (funções e tabelas), de policies (164) e de funções (137) **idênticos**; privilégios padrão do `postgres` sem `anon` em tabelas e funções; 106 migrations; avisos de segurança idênticos |
| Observação | tráfego autenticado e do worker 100% 2xx; 0 `permission denied`; fumaça com e sem login normal (Agenda inativa de propósito) |

**Limites:** o `supabase_admin` e as sequências ainda concedem a `anon`; GraphQL e Storage fora do escopo. **Rollback não foi necessário.**

## 11. Aplicação em produção do M1 e do M2 (23/10/2026)
**Autorizada expressamente pelo dono** (mesclar #173 a #175 e aplicar M1 e M2). Plano e resultado completos em `docs/PLANO_APLICACAO_M1_M2.md` (PR #181, mesclada). Registradas em produção como `agenda_rls_escrita` (versão `20261023151105`) e `agenda_gatilho_indicacoes` (versão `20261023151209`).

| Etapa | Resultado |
|---|---|
| M1 (#174) | 3 policies restritivas em `appointments` (inserir, alterar, apagar); `appointments` passou de 2 para 5 policies e o banco, de 164 para 167; funções, privilégios e gatilhos **idênticos** (`md5`) |
| M2 (#175) | `referrals_on_appointment()` recriada com a regra do módulo; `SECURITY DEFINER`, `search_path=public`, executam só `postgres` e `service_role`; as outras 136 funções e os privilégios **idênticos**; contagens de agendamentos, indicações, recompensas e eventos **iguais**; avisos de segurança idênticos (4 + 10 + 27 + 1) |
| Observação | tráfego autenticado e do worker 100% 2xx, 0 `permission denied` e 0 violações de RLS; o dono abriu o app logado e confirmou que está tudo normal |

**Limites:** o ensaio de escrita como `authenticated` em produção não foi feito (bloqueado pelo classificador de permissões); o comportamento é coberto pelos testes de integração, verdes no CI contra o Supabase real. O M3 (leitura) não foi implementado: depende do F57 (`docs/CONTRATO_LEITURA_F57.md`). O M2 segue com a omissão silenciosa aceita pelo dono (sem M2b). Rollback não foi necessário.

## 12. Aplicação em produção da fase 2 do F57 (23/10/2026)
**Autorizada expressamente pelo dono.** Policies restritivas de leitura em `contacts`, `contact_identities` e `contact_memory` (clientes, conversas, agenda, radar ou campanhas, ou equipe Naya), migration `f57_leitura_contatos` (versão `20261023191255`). Plano e resultado: `docs/PLANO_F57_FASE2_POLICY_CONTATOS.md`. Pós-validação: 170 policies (167 + 3), `md5` de funções, de privilégios e das demais policies idênticos, avisos iguais, logs 100% 2xx. A fase 1 (telas, #182) foi mesclada junto. Ainda abertos no F57: o módulo como condição de leitura (M3) e as funções agregadas com checagem (D2).
