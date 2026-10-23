# Plano de aplicação em produção: D2, visão porteiro da Agenda (migration `20261214000012_d2_visao_porteiro_agenda.sql`)

**Status: mesclado na `main` (#186 e #187, CI completo verde); pré-validação e **aplicação em produção feitas em 23/10/2026 (seções 8 e 9)**, por autorização expressa do dono.** Plano de origem: `docs/PLANO_M3_D2_LEITURA_AGENDA.md` (opção γ). O M3 (policies de `appointments`) é uma fase seguinte e não faz parte desta.

## 1. O que muda
- Novo schema **`private`** (fora da API: `api.schemas = ["public","graphql_public"]`), com:
  - `private.agenda_appointments`: visão que devolve agendamentos só para equipe Naya, servidor (`service_role`), sessões sem `SET ROLE` (editor SQL, cron) e quem tem `agenda`, `radar`, `clientes`, `campanhas` ou `relatorios` **com a Agenda permitida no módulo** (`off` e `shadow` liberam; `on` com a Agenda desligada ou vencida bloqueia);
  - `private.agenda_clients()` e `private.agenda_livre_para(uuid)`: duas funções `SECURITY DEFINER` chamadas só por essa visão e por `free_professionals` (evitam mexer nos grants de `can_use_module` e `module_allowed`).
- **14 funções invoker** (`ads_return`, `alerts`, `booking_demand`, `contact_journey`, `contact_summary`, `free_professionals`, `panel_summary`, `report_series`, `report_customers`, `report_offerings`, `report_professionals`, `report_top_customers`, `report_top_visitors`, `service_dashboard`, `talk_today`) e a view `contact_crm` passam a ler a visão em vez de `appointments`. Troca puramente textual; continuam invoker, com a RLS das outras tabelas.
- `free_professionals` ganha **guarda própria** (disponibilidade não pode virar "todos livres"): lista vazia sem a permissão `agenda` ou com o módulo desligado.
- **Efeito para o usuário:** com a Agenda desligada em `on`, o Dashboard, os Relatórios, o Radar e a ficha mostram **zero** nos números de agendamento (sem erro); perfis sem nenhuma permissão de fatos veem neutro mesmo com a Agenda ativa. O servidor (assistente, MCP, agendador público, resumo diário) e a equipe Naya seguem como hoje.

## 2. Fatos de produção que importam
- Uma única empresa (`studio-exemplo`): `enforcement = on`, **Agenda desligada**, 74 agendamentos. **Depois do D2 o Dashboard dela mostra zero agendamentos para o dono** (o desenho; a Agenda está inativa de propósito). A equipe Naya continua vendo.
- `authenticated` executa `can_use_module` e não `module_allowed`; `service_role` faz o contrário. Por isso a visão usa funções do dono.
- Callers com chave de servidor: `src/lib/booking.ts` (agendador público) e `src/lib/assistant.ts`; ambos passam pelo ramo `service_role`.

## 3. Pré-validação (somente leitura)
| # | Consulta | Esperado antes |
|---|---|---|
| P1 | schema `private` | não existe |
| P2 | `md5` das 15 definições (14 funções + `contact_crm`) | guardar |
| P3 | `md5` de **todas** as funções do `public` e de privilégios (`authenticated`/`service_role`) | funções `b94b6634…`, `authenticated` `482d5834…`, `service_role` `fa9a8676…`; tabelas `authenticated` `954be314…` |
| P4 | policies | 170 |
| P5 | `contact_crm` `security_invoker` | verdadeiro |
| P6 | histórico de migrations | 109 |
| P7 | avisos de segurança | 4 + 10 + 27 + 1 |
| P8 | logs 24h: quem chama `/rpc/panel_summary`, `service_dashboard`, `report_*`, `talk_today`, `alerts` e `/rest/v1/contact_crm` (papel e status) | 100% 2xx; anotar se há `service_role` |
| P9 | `EXPLAIN` das consultas do Radar e do Dashboard (contra `docs/PERFORMANCE.md`) | guardar |

**Parar se:** aparecer chamada `service_role` ou de outro papel a essas funções que não esteja prevista, ou o `EXPLAIN` mostrar degradação relevante.

## 4. Aplicação
Uma chamada `apply_migration` com o SQL **exato** do arquivo da `main` (conferir o `md5` do arquivo contra o commit aprovado). Transacional: se falhar, nada muda.

## 5. Pós-validação (somente leitura)
| # | Verificação | Esperado |
|---|---|---|
| V1 | schema `private`: 2 funções e 1 visão; `anon` sem acesso | sim |
| V2 | as 15 definições contêm `private.agenda_appointments` e nenhuma lê `public.appointments` direto | sim |
| V3 | `md5` de funções do `public` | **muda** só nas 15 (anotar o novo valor); contagem de funções do `public` igual (137) |
| V4 | privilégios de `authenticated` e `service_role` (funções e tabelas) | **idênticos** a P3 |
| V5 | policies | 170, `md5` iguais |
| V6 | `contact_crm` | `security_invoker` verdadeiro |
| V7 | migrations | 110 |
| V8 | avisos de segurança | iguais |
| V9 | `/rest/v1/private/...` ou qualquer rota para `private` | não existe (a API só expõe `public` e `graphql_public`) |

### Fumaça (com login: dono)
Dashboard (agendamentos em zero com a Agenda desligada), Radar, Contatos, ficha de contato, Relatórios, Conversas. Sem login: `/agendar/studio-exemplo` continua mostrando horários (usa chave de servidor).
### Observação (30 minutos)
Logs agregados: respostas não 2xx em `/rest/v1/rpc/*` e `/rest/v1/contact_crm`; `permission denied` no Postgres; worker 100% 2xx. Qualquer erro novo aciona o rollback.

## 6. Rollback
`supabase/rollbacks/20261214000012_d2_visao_porteiro_agenda.down.sql` (testado): recria as 14 funções e a `contact_crm` com o texto anterior e remove a visão, as duas funções e o schema `private`. Sem perda de dados. Depois, conferir que o `md5` das funções volta ao de P3.

## 7. Riscos e limites
- **Médio:** 15 definições mudam. Mitigação: troca mecânica, 65 arquivos de integração verdes contra Postgres real no CI, matriz por perfil (`m3-0-leitura-funcoes-agenda.test.ts`) e testes da visão (`f57-d2-visao-porteiro.test.ts`).
- A visão lista as colunas atuais de `appointments`; coluna nova só entra recriando a visão.
- Sessões sem `SET ROLE` (editor SQL, cron) ignoram a regra, como já ignoravam a RLS.
- A leitura linha a linha de `appointments` (Agenda) segue aberta a membros até o M3.
- Não libera empresa nem substitui B1, B2 e B4.

## 8. Resultado da pré-validação (23/10/2026, somente leitura)
| # | Verificação | Resultado |
|---|---|---|
| P1 | schema `private` | **não existe** (como esperado) |
| P2 | 15 definições (14 funções + `contact_crm`) | `md5` das 15 funções `732212df9abdd818ed54e8e8cac0361c`; `contact_crm` `a85edc3dc707eca9e2406c96f3e32120` (referências para comparar depois da aplicação) |
| P3 | funções do `public` / privilégios | 137 funções; `md5` das funções `b94b6634e4ac687b13d30c4b313aa8c3`; `authenticated` `482d583424e55a4e6e1a9e0b1d7d7fa0`; `service_role` `fa9a867666f7d50beff67776e3a9b5e8`; tabelas `authenticated` `954be314382d49464b1dc1a5fcdeb5e4` |
| P4 | policies | 170 |
| P5 | `contact_crm` | `security_invoker = true` |
| P6 | histórico de migrations | 109 |
| P7 | avisos de segurança | 4 + 10 + 27 + 1 (iguais) |
| P8 | logs 24h dessas funções e da view | `authenticated`: `contact_crm` 48, `alerts` 10, `panel_compare` 8, `service_dashboard` 8, todos 2xx; **`service_role`: `booking_demand` 2 (2xx)**, o que confirma que o ramo do servidor é indispensável |
| P9 | `EXPLAIN` das consultas | **não feito em produção** (exigiria assumir o papel do usuário); a base tem 41 contatos e 74 agendamentos, custo desprezível; a medição fica para antes de qualquer empresa real |
| Contexto | empresas em `on` / agendamentos | 1 / 74 |

Nenhuma divergência em relação ao esperado; nada foi aplicado.

## 9. Resultado da aplicação (23/10/2026)
Registrada em produção como `d2_visao_porteiro_agenda` (versão `20261023204545`), com o arquivo `20261214000012_d2_visao_porteiro_agenda.sql` da `main` (`md5` `a8e7552df87c0ee881c7f1c82b89a1ff`) aplicado inteiro, numa chamada. Pilha mesclada com CI completo verde: #186 `0ed1e77`, #187 `af2c80e`.

| Etapa | Resultado |
|---|---|
| Aplicação | `apply_migration`: sucesso |
| V1 | schema `private` com `agenda_clients` e `agenda_livre_para` (definer) e a visão `agenda_appointments` (`security_invoker=false`); `anon` sem `USAGE` no schema e sem `SELECT` na visão; `authenticated` e `service_role` com `SELECT` |
| V2 | as **15 funções** contêm `private.agenda_appointments` e **todas continuam invoker** (0 definer entre elas); `contact_crm` usa a visão e **não lê mais `appointments`** |
| V3 | 137 funções no `public` (igual); `md5` do conjunto mudou como esperado (`b94b6634…` → `616b1c71…`) |
| V4 | privilégios de `authenticated`/`service_role` (funções) e de tabelas de `authenticated`: **idênticos** (`482d5834…`, `fa9a8676…`, `954be314…`) |
| V5, V6, V7 | 170 policies (igual); `contact_crm` `security_invoker=true`; histórico 109 → 110 |
| V8 | avisos de segurança idênticos (4 + 10 + 27 + 1) |
| Coerência | 74 agendamentos; a visão lida por sessão sem `SET ROLE` devolve os 74 (como a tabela) |
| Observação de logs | tráfego autenticado (42) e do servidor (15) **100% 2xx** logo após a aplicação; 0 `permission denied`, 0 violação de RLS, 0 "does not exist" |

**Limites:** o `md5` isolado das outras 122 funções não foi guardado antes (só o do conjunto); a migration é transacional e só recria as 15, e os testes do CI (Supabase real) cobrem a igualdade das demais. `EXPLAIN` em produção não feito. **O dono abriu o app logado depois da aplicação e confirmou que está tudo normal** (Dashboard com agendamentos zerados, como esperado, 23/10/2026). Rollback não foi necessário.
