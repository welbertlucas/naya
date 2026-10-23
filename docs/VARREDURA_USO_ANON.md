# Varredura do uso do papel `anon` (passos 3b e 3c do endurecimento de grants)

Pergunta: **algum caminho do app lê ou escreve tabelas, ou chama funções, com o papel `anon`?** Se não, revogar o DML de `anon` nas tabelas (3b) e o `EXECUTE` de `anon` nas 42 funções invoker (3c) não quebra nada.
**Só leitura de código.** Nenhum dado de produção foi consultado nesta varredura (os fatos de produção vêm de `docs/AUDITORIA_PRODUCAO_SEGURANCA_RLS.md`). **Os passos 3b e 3c NÃO foram autorizados nem aplicados.**

## 1. O que roda como `anon`
Uma requisição ao PostgREST roda como `anon` quando usa a chave publicável **sem sessão de usuário**. A chave publicável é pública (`NEXT_PUBLIC_*`, vai no navegador), então **qualquer pessoa na internet** pode chamá-la direto, sem passar pelo app; esse é o motivo de `anon` não precisar de privilégio nenhum que o app não use.

## 2. Resultado da varredura
| Caminho | Cliente usado | Toca tabela ou função como `anon`? |
|---|---|---|
| Páginas e ações públicas (`/agendar`, `/indicacao`, `/minhas-indicacoes`, `/pesquisa`, `/p`, `/q`, `/arte`, `/sair-email`, `/convite`) | **chave de servidor** (`createAdminClient`) para **todo** acesso a tabela | **Não** |
| `getBrand(...)` (usado por 7 páginas públicas) | `createAdminClient` quando o 2º argumento é `true` (padrão: sessão) | **Não**: as 7 chamadas em rotas públicas passam `true` (conferido) |
| Login, troca de senha, confirmação, callback (`/login`, `/auth/*`) | chave publicável **só para a API de Auth** (`signInWithPassword`, `signInWithOtp`, `resetPasswordForEmail`, `verifyOtp`, `exchangeCodeForSession`, `setSession`) | **Não** (Auth não passa pelas tabelas do `public`) |
| `/p/[token]` (prévia de pesquisa) | sessão do usuário + `rpc("has_perm")` | **Não passa a depender de `anon`**: `has_perm` já não é executável por `anon` e o código trata a recusa como "sem acesso" |
| Webhooks, cron, MCP, saúde (`/api/webhooks/*`, `/api/cron/*`, `/api/mcp`, `/api/health/*`, `/api/email/*`) | chave de servidor (ou libs que a usam) | **Não** |
| `/api/gateway/*` e `/api/instagram/*` | sessão do usuário; o proxy exige login (não estão em `PUBLIC_PATHS`) | **Não** |
| Páginas do app (`/c/*`, `/painel`, `/conta`) | sessão do usuário (papel `authenticated`) | **Não** (o proxy manda para o login quem não tem sessão) |
| Componentes de navegador (`createBrowserClient`: uploads, gravador de áudio, chat da equipe) | sessão do usuário, só dentro do app logado | **Não** |
| Nenhum outro uso da chave publicável | — | `grep` por `PUBLISHABLE_KEY`/`ANON_KEY` fora de `src/lib/supabase` e `src/proxy.ts`: **vazio** |

**Conclusão do código:** **nenhum caminho do app depende de privilégio de tabela nem de `EXECUTE` de função para `anon`.** Revogar 3b e 3c não deve alterar o comportamento do app.

## 3. O que a varredura NÃO cobre (não verificado)
1. **Tráfego real de `anon` em produção.** Não consultei os logs da API. Uma consulta agregada (contagem por caminho e papel, sem valores) provaria que não há uso real; **depende de autorização**.
2. **Integrações externas** que usem a chave publicável (scripts, automações de terceiros): invisíveis ao repositório.
3. **Storage** (buckets e suas policies): fora do escopo, são regras separadas das tabelas.
4. **Componentes da plataforma** (Studio, Realtime) que possam usar `anon`: não verificados.

## 4. Recomendação
- **3b e 3c são seguros do ponto de vista do código.** Antes de aplicar em produção, recomendo **(a)** a consulta agregada de logs (item 1 da seção 3) e **(b)** um teste de fumaça sem login depois da migration (login, `/agendar`, `/indicacao`, `/pesquisa`).
- Fazer em **uma migration separada**, em PR em rascunho, com pré e pós-validação somente leitura, teste que trave a regressão (nenhuma tabela com DML para `anon`, nenhuma função invoker executável por `anon`) e rollback com os `GRANT` de volta.
- **Cuidado de implementação:** funções novas dão `EXECUTE` ao `PUBLIC` (que `anon` herda); revogar só de `anon` não basta, é preciso revogar também do `PUBLIC` e ajustar os privilégios padrão. Foi o que o teste do GraphQL mostrou.
- Os privilégios padrão cobrem só objetos criados pelo papel que roda a migration; objetos da plataforma (`supabase_admin`) ficam fora.
