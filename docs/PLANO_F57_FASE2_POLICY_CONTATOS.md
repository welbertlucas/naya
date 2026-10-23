# F57, fase 2: policy de leitura em contatos (migration `20261214000011_f57_leitura_contatos.sql`)

**Status: preparada e testada em ambiente de teste. NÃO aplicada em produção.** Depende da fase 1 (PR #182, telas) e de autorização expressa do dono para aplicar.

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
