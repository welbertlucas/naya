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
- Quem publica é o job `deploy` de `.github/workflows/testes.yml`: roda em push na `main` (ou no disparo manual "Run workflow" na `main`), só depois dos jobs `unit` e `supabase` passarem.
- **Concorrência:** as execuções fora de PR usam um grupo por branch, sem cancelar a que está rodando; cada PR tem o seu grupo. Isto NÃO é uma fila FIFO garantida: o GitHub mantém uma só execução pendente por grupo e cancela a pendente mais velha. É seguro porque a execução que sobra testa e publica o estado atual da `main` (que contém o commit descartado) e porque o deploy tem uma guarda própria.
- **Guarda (`scripts/f27-guarda-deploy.sh`):** lê o último deployment `Production` com sucesso no GitHub e NÃO publica um commit anterior a ele. Se não consegue decidir (erro da API, SHA fora da história, histórico divergente), o job falha em vez de adivinhar.
- **Publicação confirmada:** o deploy leva `--meta deployedSha=<SHA testado>` e o job confere, pela API da Vercel, que existe um deployment de produção `READY` com esse SHA (`scripts/f27-confirmar-publicacao.sh`). Só então grava o deployment `Production` no GitHub (`scripts/f27-registrar-deploy.sh`) e escreve o resumo da execução com SHA testado, SHA publicado e URL. "A CLI terminou sem erro" não conta como publicado.
- O build roda na Vercel com as variáveis de produção que já estão lá; nenhum segredo de produção vai para o GitHub. Segredos do repositório: `VERCEL_TOKEN`, `VERCEL_ORG_ID` e `VERCEL_PROJECT_ID`, só nos passos que os usam.
- Reverter: tirar o bloco `git` de `vercel.json` devolve o deploy automático da Vercel.
- Se o commit mais novo reprovar no CI, nada publica: a produção fica no último commit aprovado e publicado. PR só de documentação não roda o CI e não publica.
