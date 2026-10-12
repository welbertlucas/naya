# Ambientes (F18)

| Ambiente | Banco | Segredos |
|---|---|---|
| Production (Vercel) | Supabase de produção | os de produção |
| Preview (Vercel, cada PR) | **nenhum remoto**: o app responde 503 se apontar para banco remoto | `NAYA_SECRET` própria; sem `SUPABASE_SECRET_KEY`, sem `RESEND_API_KEY` de produção |
| Development (`next dev`) | Supabase local no Docker (`npx supabase start`) | `NAYA_SECRET` própria (`node scripts/gerar-naya-secret.mjs`) |

A trava está em `src/lib/env-guard.ts` e vale em tempo de execução: `createAdminClient`, cliente de sessão, cliente implícito e `src/proxy.ts`.
Fora da produção (`VERCEL_ENV` diferente de `production`) só passa Supabase local (127.0.0.1, localhost, host.docker.internal) ou host listado em
`NAYA_NONPROD_SUPABASE_HOSTS`. Produção não muda. Build e testes não são bloqueados. TEST_MODE_* não é tocado.

## Desenvolvimento local
1. `npx supabase start` (Docker), depois `npx supabase status` para ver URL e chaves LOCAIS.
2. Copie `.env.development.example` para `.env.local` e preencha com essas chaves e uma `NAYA_SECRET` nova.
3. Se hoje seu `.env.local` aponta para o banco de produção, o `next dev` passa a responder 503 até você trocar (é o objetivo).

## O que o dono faz na Vercel (nada foi alterado pelo código)
Painel Vercel > projeto naya > Settings > Environment Variables. Para cada variável abaixo, edite e **desmarque Production, deixando só o ambiente indicado** (ou apague a cópia de Preview/Development):
1. `SUPABASE_SECRET_KEY`: remover de **Preview** e **Development** (deixar só Production).
2. `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: remover de **Preview** (o Preview ficará bloqueado, 503, até existir um projeto Supabase só de teste; aí cadastre-as no Preview e liste o host em `NAYA_NONPROD_SUPABASE_HOSTS`).
3. `NAYA_SECRET`: gerar uma nova com `node scripts/gerar-naya-secret.mjs` e cadastrar só em **Preview** com `! npx vercel env add NAYA_SECRET preview`; a de Production não pode ser repetida. Não cadastre em Development (use o `.env.local`).
4. `RESEND_API_KEY`, `CRON_SECRET` e chaves de IA/Azure/Meta: remover de Preview e Development.
5. NÃO remover `TEST_MODE_*` (F15 é só no dia do piloto).
Depois: abra o Preview de uma PR; o esperado é a página "Ambiente bloqueado" (503) e, nos Logs, "Ambiente bloqueado (F18)".

## Deploy de produção só com testes verdes (F27)
- O deploy automático da Vercel para a `main` está DESLIGADO em `vercel.json` (`git.deploymentEnabled.main = false`); os previews dos PRs continuam pela Vercel.
- Quem publica é o job `deploy` de `.github/workflows/testes.yml`: roda em push na `main` (ou no disparo manual "Run workflow" na `main`), só depois dos jobs `unit` e `supabase` passarem, uma execução de cada vez, e só para o commit mais novo (se a `main` já tem código mais novo, a execução desse é quem publica). O build roda na Vercel com as variáveis de produção que já estão lá; nenhum segredo de produção vai para o GitHub.
- O dono cria, em GitHub > Settings > Secrets and variables > Actions, os segredos `VERCEL_TOKEN` (token da Vercel da equipe projetonaya), `VERCEL_ORG_ID` e `VERCEL_PROJECT_ID`. Criar ANTES do merge que traz esta mudança: sem eles o job falha cedo e a produção não atualiza.
- Reverter: tirar o bloco `git` de `vercel.json` devolve o deploy automático da Vercel.
- Se o commit mais novo reprovar no CI, nada publica: a produção fica no último commit aprovado. PR só de documentação não roda o CI e não publica.
