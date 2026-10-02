# Desempenho — o que foi feito e como medir (2026-10-02)

Diagnóstico de lentidão no carregamento, medido em produção (empresa de exemplo `studio-exemplo`, 41 contatos,
9,8 mil respostas de NPS, 615 respostas de pesquisas). Vercel `gru1` e Supabase `sa-east-1` (ambos em São Paulo): a
região não era problema. O JIT do Postgres já estava desligado.

## Causas encontradas e correções

| # | Causa | Correção | Commit / migration |
|---|---|---|---|
| 1 | `nps_report` estourava o `statement_timeout` (RLS chamando `has_perm`/`can_access` por linha em `nps_answers`, `survey_*`…) | Função `security definer` com a checagem de acesso uma vez por chamada | `20261113000001` |
| 2 | Radar levava ~9 s (aba Listas) e ~4,4 s (Kanban): a view `contact_crm` faz subconsultas por contato e **nenhuma** tabela tinha índice por `contact_id`; a página fazia ~25 consultas à view | 6 índices (`contact_id` em `nps_responses`, `appointments`, `sales`, `conversations`, `contact_identities`; `(client_id, created_at)` em `nps_responses`) | `20261115000001` |
| 3 | `alerts`, `waiting_reply` e `brain_maturity` rodavam duas vezes por página (layout + página) | `React cache` por requisição em `src/lib/metrics.ts` | `c9acfe6` |
| 4 | Respostas do NPS: RPC trazia 200 linhas (~1,1 s no banco), a página filtrava em JavaScript e devolvia 540 KB | `survey_responses_page` (filtros, busca e paginação no SQL, 25 por página, sem o teto de 200) | `20261116000001` |
| 5 | **RLS por linha em todo o sistema**: `has_perm(client_id, 'x')` e `can_access(client_id)` (join em `members`/`roles`) eram chamadas uma vez por linha lida | Policies passam a usar `(select is_staff()) or client_id = any (array(select perm_clients('x')))`, avaliado uma vez por consulta (InitPlan). Mesma regra de acesso. 3 lotes, 112 tabelas/policies | `20261117000001`, `20261118000001`, `20261119000001` |

Rede de segurança do item 5: `tests/integration/rls-visibilidade.test.ts` guarda a matriz de quem lê/atualiza/apaga
o quê, em todas as tabelas com `client_id`, para 6 perfis (dono A, recepção A, sem permissões A, dono B, equipe Naya,
visitante) e 2 empresas. Snapshot em `tests/integration/__snapshots__/rls-visibilidade.json`. Ficou **idêntico** nos 3
lotes (PGlite e Supabase completo no GitHub Actions). Só se regrava de propósito:
`UPDATE_RLS_SNAPSHOT=1 npm run test:integration -- rls-visibilidade`.

Fora do item 5, de propósito: `clients` (policy `can_access(id)`, outro formato) e as policies de `storage.objects`
(`has_perm` sobre o nome do arquivo, não sobre uma coluna `client_id`). **Tabela nova com `client_id`: escreva a policy
já no formato barato** (copie de qualquer tabela do lote 3) e adicione a linha de exemplo na fixture.

## Resultado (banco, como usuário autenticado; mediana de 3)

| Consulta | Antes | Depois |
|---|---|---|
| `panel_compare` 30d | 261 ms | 15 ms |
| `service_dashboard` 30d | 142 ms | 20 ms |
| `alerts` | 64 ms | 19 ms |
| `message_heatmap` / `after_hours` | 31 / 35 ms | 5 / 7 ms |
| `contact_crm`, lista de 100 contatos | ~1.000 ms (antes dos índices) | 2 ms |
| Respostas do NPS, aba "Nota ≤6" | 1.535 ms | 17 ms |
| Respostas do NPS, página padrão | ~1.100 ms | 18 ms |
| Contagem de `nps_responses` (30 dias) | 83 ms | 3 ms |
| `nps_report` 12 meses | 140 ms | ~130 ms (já era `security definer`) |

Páginas (tempo total até o fim da resposta, navegador logado):

| Página | Antes | Depois |
|---|---|---|
| Radar, aba Listas | 8,5 a 9,2 s | ~0,6 s |
| Radar, aba Kanban | 4,4 s | ~0,5 a 0,9 s |
| Dashboard | 1,3 a 2,4 s | ~0,5 a 0,6 s |
| Respostas do NPS | 1,8 a 2,6 s, 540 KB | ~0,3 s, 119 KB |
| Agenda | 0,9 a 1,4 s | ~0,5 s |
| Demais páginas | 0,23 a 0,8 s | 0,27 a 0,6 s |

O primeiro pedido depois de um deploy ou de uma migration pode levar 1 a 2 s (cache frio).

## Como medir de novo

- Banco: `scripts/medir-rls.sh [slug]` (usa o projeto ligado; transações desfeitas, não grava nada).
- Páginas: abrir o sistema logado e medir `fetch('/c/<slug>/<página>', {credentials:'include', cache:'no-store'})`.
- Atenção: a primeira execução de cada consulta costuma ser mais lenta (cache); compare medianas.

## O que ainda poderia ser feito (não é urgente)

- Piso de ~300 ms em toda navegação: o layout chama `getUser()` (ida ao Auth) e ~9 consultas por HTTP separado.
- O slot de Primeiros passos roda ~12 consultas em toda página do dono (em Suspense, não atrasa o primeiro byte).
- Conversas (234 KB) e Contatos (195 KB) ainda trazem a lista inteira, sem paginação.
- `nps_report` roda duas vezes na Visão geral (período atual e anterior), ~130 ms cada.
- Logo (82 KB) e favicon (100 KB) maiores que o necessário.
- Os dados de teste são da empresa de exemplo; num cliente com milhares de contatos, repetir a medição.
