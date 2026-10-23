# Plano de aplicação em produção: grants de `anon` (passos 3b e 3c, PR #180)

**Status: aplicado em produção em 23/10/2026 (seção 8).** O plano abaixo foi seguido sem desvios.

## 1. O que será aplicado
`supabase/migrations/20261214000010_grants_anon.sql` (PR #180, CI completo verde no commit `a9d44ca`):
- **3b:** `REVOKE ALL` de `anon` em todas as tabelas, views e afins do `public`.
- **3c:** `REVOKE EXECUTE` de `anon` e do `PUBLIC` nas funções do `public`; `authenticated` e `service_role` recebem o `EXECUTE` de volta **só onde já tinham** (decisão por função, lida com `has_function_privilege` antes do revoke).
- Privilégios padrão: objetos novos nascem sem acesso de `anon` (e funções sem `EXECUTE` do `PUBLIC`).

**Evidência de que é seguro:** varredura do código (`docs/VARREDURA_USO_ANON.md`) e logs da API de produção em 24h (22 a 23/10/2026): **zero** requisições a `/rest/v1` ou `/graphql` com chave publicável sem JWT. Todo o tráfego é `authenticated` (app, chave publicável + JWT) ou `sb_secret` (worker e rotas do servidor). Leituras de avatar em `/storage/v1/object/public/` sem JWT existem, mas não passam pelas tabelas do `public`.

## 2. Pré-condições
1. PR #180 com CI completo verde no commit a aplicar (conferir o hash) e aprovada pelo dono.
2. Janela fora do pico (os revokes pegam travas curtas por objeto; são ~92 tabelas e ~137 funções).
3. Quem aplica e quem faz a fumaça definidos (B2 do handoff continua aberto).
4. Ordem em relação a M1/M2: **independente**. Se M1/M2 entrarem antes, a migration cobre os objetos novos; se entrarem depois, os objetos nascem sem `anon` pelos privilégios padrão.

## 3. Pré-validação (somente leitura, `SELECT` em catálogo)
Rodar com a guarda de SELECT usada na auditoria e **guardar os resultados** (são a base do rollback exato e da comparação).

| # | Consulta | Esperado antes |
|---|----------|----------------|
| P1 | tabelas do `public` com algum privilégio para `anon` (`information_schema.role_table_grants`, `grantee='anon'`) | > 0 (hoje o padrão concede tudo) |
| P2 | funções do `public` (sem extensões) com `has_function_privilege('anon', oid, 'EXECUTE')` | > 0 |
| P3 | lista completa de P1 e P2 (nome, privilégio), **salva** para o rollback exato | — |
| P4 | `md5` de `string_agg` das funções executáveis por `authenticated`, e o mesmo para `service_role` | guardar os dois valores |
| P5 | `md5` dos privilégios de tabela de `authenticated` e de `service_role` (`role_table_grants`) | guardar os dois valores |
| P6 | `md5` agregado das policies (164) e das funções (137), como na auditoria (Q15 e Q16) | iguais aos da auditoria |
| P7 | policies do schema `storage` que chamam funções do `public` (`pg_policies`, `schemaname='storage'`, texto com `public.`) | **0 esperado**; se houver, parar e avaliar (policy avaliada como `anon` passaria a falhar) |
| P8 | privilégios padrão (`pg_default_acl`) | guardar |
| P9 | histórico de migrations | 105 |
| P10 | `get_advisors` de segurança | guardar |

**Parar se:** P7 trouxer policy que dependa de função do `public` avaliada por `anon`; P6 divergir da auditoria; ou houver tráfego novo de `anon` (repetir a consulta de logs de 24h na véspera).

## 4. Aplicação
1. Aplicar **exatamente** o conteúdo do arquivo da `main` após o merge (ou do commit aprovado), com `apply_migration`, em uma única chamada. Sem edição manual.
2. Se falhar, a migration é transacional: nada muda. Reportar o erro e não repetir às cegas.
3. Registrar horário de início e fim.

## 5. Pós-validação (somente leitura)
| # | Verificação | Esperado |
|---|-------------|----------|
| V1 | P1 | **0** tabelas com privilégio para `anon` |
| V2 | P2 | **0** funções executáveis por `anon` |
| V3 | funções do `public` com `EXECUTE` para o `PUBLIC` (`aclexplode`, grantee 0) | **0** |
| V4 | P4 (dois `md5`) | **idênticos** aos de antes |
| V5 | P5 (dois `md5`) | **idênticos** aos de antes |
| V6 | P6 | **idênticos** (policies e funções não mudam) |
| V7 | P8 | sem acesso de `anon` nos padrões de tabela e função |
| V8 | P9 | 106 migrations |
| V9 | P10 | avisos **idênticos** aos de antes |

### Fumaça (sem login e com login)
- **Sem login:** `/login`, `/agendar/<empresa>`, `/indicacao/<código>`, `/pesquisa/<token>`, `/p/<token>`, `/q/<token>`, `/minhas-indicacoes/<token>`. Todas usam o servidor com `sb_secret`; devem abrir como antes.
- **Com login (equipe e dono de empresa):** Dashboard, Contatos, Radar, Agenda, Conversas, `/painel/empresa/<slug>/modulos`.
- **Worker:** `worker_heartbeats` e `claim_*` seguem com status 200 nos logs (usam `sb_secret`, não deveriam mudar).

### Observação por 30 minutos
Consulta de logs agregada (sem valores): contagem de `postgres_logs` com `permission denied` e de respostas 401/403/42501 em `/rest/v1` por caminho. **Linha de base hoje: nenhum 4xx de privilégio relevante.** Qualquer `permission denied` novo para `authenticated` ou `service_role` aciona o rollback.

## 6. Critérios de rollback
Rollback imediato se: V4 ou V5 divergirem; a fumaça com login falhar; ou aparecer `permission denied` novo para `authenticated`/`service_role`.

### Rollback aproximado (do PR)
```sql
grant select, insert, update, delete on all tables in schema public to anon;
grant execute on all functions in schema public to anon;
alter default privileges in schema public grant select, insert, update, delete on tables to anon;
alter default privileges in schema public grant execute on functions to anon;
alter default privileges grant execute on functions to public;
```
Ele devolve o padrão do Supabase (`anon` com tudo). Como é uma aproximação, preferir o **rollback exato**: reaplicar só os `GRANT` listados em P3 (os que `anon` realmente tinha) e, se for o caso, o `GRANT EXECUTE ... TO PUBLIC` para as funções que o tinham. Como o `anon` não tem uso real, o rollback aproximado também é aceitável para restabelecer o serviço rápido; depois reavaliar.

Efeito esperado do rollback no app: nenhum (o app não usa `anon`). O risco real desta mudança é só o caso P7 ou um uso externo invisível ao repositório, daí a observação de 30 minutos.

## 7. Depois
- Atualizar `docs/AUDITORIA_PRODUCAO_SEGURANCA_RLS.md` (seção de grants) com data, pré e pós-validação.
- GraphQL segue fora (não revogável por migration; `pg_graphql` não instalada). Decisão do dono: manter inoperante ou desligar o schema pelo painel.
- Sequências e Storage ficam para uma etapa própria, se o dono quiser.

## 8. Resultado da aplicação (23/10/2026)
**Autorizada expressamente pelo dono.** Registrada em produção como a migration `grants_anon`, versão `20261023133554` (SQL idêntico ao arquivo `20261214000010_grants_anon.sql`, `md5` conferido contra o commit aprovado `a9d44ca`).

| Etapa | Resultado |
|---|---|
| Véspera | logs da API (24h): 0 requisições `anon` a `/rest/v1` ou `/graphql`; estado igual ao da pré-validação (87 relações com privilégio de `anon`, 105 migrations) |
| Aplicação | `apply_migration`: sucesso, uma chamada, sem edição |
| V1 a V3 | `anon`: **0** relações com privilégio, **0** funções executáveis, **0** funções com `EXECUTE` para o `PUBLIC` |
| V4 e V5 | `md5` de funções e de privilégios de tabela de `authenticated` e de `service_role` **idênticos** aos da pré-validação |
| V6 | policies (164) e funções (137) **idênticas** (`md5`) |
| V7 | privilégios padrão do `postgres` no `public`: `anon` saiu de tabelas e funções; `authenticated` e `service_role` ficaram. Sequências ainda concedem a `anon` (fora do escopo) |
| V8 | 106 migrations |
| V9 | avisos de segurança **idênticos** (4 + 10 + 27 + 1) |
| Logs após a aplicação | tráfego do worker (`sb_secret`) e do app (`authenticated`) **100% 2xx**; 0 `permission denied` no Postgres |
| Fumaça com login (dono) | Dashboard, Radar/Contatos, Conversas, Satisfação, Cérebro e Marketing normais; Agenda mantida inativa de propósito. `contact_crm` e `contacts` devolveram linhas |
| Fumaça sem login | `/login` 200, `/privacidade` 200, `/agendar/studio-exemplo` 200, `/q/<token inválido>` 200, `/indicacao`, `/pesquisa`, `/p` e `/minhas-indicacoes` com token inválido 404 (página de "não encontrado", sem erro 500), `/painel` redireciona (307) para o login, `/api/health/worker` 200 |

**Limites:** objetos criados pelo `supabase_admin` (plataforma) seguem com o padrão antigo; sequências, GraphQL e Storage ficaram fora. **Rollback não foi necessário** (os comandos estão no cabeçalho da migration e na seção 6).
