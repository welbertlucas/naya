# F57, fase 2: policy de leitura em contatos (migration `20261214000011_f57_leitura_contatos.sql`)

**Status: aplicada em produção em 23/10/2026 (seção Resultado).** Fase 1 (#182, telas) e fase 2 (#183) mescladas por autorização expressa do dono.

## O que faz
Três policies `RESTRICTIVE` de `SELECT` (uma em `contacts`, `contact_identities` e `contact_memory`) que exigem `clientes`, `conversas`, `agenda`, `radar` ou `campanhas` (ou equipe Naya) para ler. Soma-se por E às policies de hoje (leitura por empresa); escrita, isolamento e `service_role` não mudam. A lista é a mesma de `src/lib/read-access.ts`, e um teste trava a igualdade.

## Efeito conhecido (precisa da decisão do dono antes de aplicar)
Perfis **sem nenhuma das cinco permissões** deixam de ver nomes de contatos também nas telas que juntam contatos por funções invoker (`contact_crm`, `panel_*`, `report_*`, `nps_report`): por exemplo, um perfil personalizado só com `nps`, `relatorios`, `questionarios` ou `automacoes`. Os perfis predefinidos **não** são afetados (todos têm ao menos uma das cinco). Em produção há uma única empresa (a do dono) e nenhum perfil limitado em uso.
**Decisão do dono (23/10/2026): manter as cinco** (`clientes`, `conversas`, `agenda`, `radar`, `campanhas`). `nps`, `questionarios` e `automacoes` também usam o contato nos seus fluxos (envio de questionário, e-mail individual, respostas de NPS); se um dia forem acrescentadas, é uma linha por tabela e os testes mostram o efeito.

## Testes (`tests/integration/f57-leitura-contatos.test.ts`, 22 testes)
Matriz por perfil (dono, gerente, atendente, recepção, profissional, marketing, equipe Naya leem; "sem permissões", só nps, só relatórios, só automações, só questionários e dono de outra empresa recebem zero linhas, sem erro), cada permissão da lista sozinha libera, isolamento entre empresas, `anon` sem acesso, escrita preservada, `service_role` lendo, `contact_crm`, efeito no resumo do painel, rollback. O snapshot `rls-visibilidade.json` muda em **3 células**: "sem permissões" na empresa A em `contacts`, `contact_identities` e `contact_memory` (de 1, 1 e 2 linhas para 0).

## Plano de aplicação (quando autorizado)
1. **Pré:** logs de 24h (quem lê `contacts` e com qual papel), `md5` de policies (167) e funções (137), privilégios de `authenticated`/`service_role`, contagens, `EXPLAIN` das três consultas contra `docs/PERFORMANCE.md`, avisos de segurança.
2. **Aplicar** o SQL exato do arquivo, uma chamada.
3. **Pós:** 170 policies (167 + 3), demais `md5` idênticos; fumaça com login (Conversas, Radar/Contatos, Agenda, Campanhas, Dashboard) e com um usuário de perfil limitado, se existir; logs sem `permission denied` nem queda de 2xx; observação de 30 minutos.
4. **Rollback imediato** (sem perda de dados): soltar as três policies (comandos no cabeçalho da migration e no teste).

## Limites
Teste em PGlite e no Supabase do CI; nenhum dado de produção lido nesta fase além das policies já registradas. `conversations`, `messages`, `appointments`, `sales`, `nps_responses` e `automation_runs` continuam por empresa (decisões e fases separadas: conversas têm o seu contrato, a Agenda tem o M3).

## Resultado da aplicação (23/10/2026)
Registrada em produção como `f57_leitura_contatos` (versão `20261023191255`), SQL idêntico ao arquivo `20261214000011_f57_leitura_contatos.sql` da `main` (sem os comentários de cabeçalho). Pilha mesclada com CI completo verde: #182 `e9a122f`, #183 `5761354`.

| Etapa | Resultado |
|---|---|
| Pré-validação (leitura) | 167 policies, nenhuma restritiva em `contacts`, `contact_identities` ou `contact_memory`; 41 contatos, 32 identidades, 11 memórias; 108 migrations; `authenticated` executa `perm_clients` e `is_staff`; **os 3 membros que não são donos têm ao menos uma das cinco permissões**, então ninguém perde acesso hoje; logs de 24h: leitura de `contact_crm` e `contacts` só por `authenticated`, 100% 2xx |
| Aplicação | `apply_migration`, uma chamada: sucesso |
| Pós-validação (leitura) | 170 policies (167 + 3 restritivas de `SELECT`); `md5` das outras policies, das 137 funções, de privilégios de funções (`authenticated`/`service_role`) e de tabelas (`authenticated`) **idênticos** aos da pré; 7 gatilhos em `appointments`; 109 migrations; contagens de contatos, identidades e memórias **iguais**; avisos de segurança idênticos (4 + 10 + 27 + 1) |
| Logs após a aplicação | tráfego autenticado e do worker 100% 2xx; 0 `permission denied` e 0 violações de RLS no Postgres |

**Não feito por mim:** fumaça com login (não entro com senha) e `EXPLAIN` das consultas em produção (a base tem 41 contatos; custo desprezível). **O dono abriu o app logado depois da aplicação e confirmou que está tudo normal** (23/10/2026).
**Rollback não foi necessário** (soltar as três policies, comandos no cabeçalho da migration).
