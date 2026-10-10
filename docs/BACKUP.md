# Backup do banco (F06)

O Supabase Free não tem backup. O workflow `.github/workflows/backup.yml` roda todo dia (06:17 UTC) e manualmente
(Actions → Backup → Run workflow): faz `pg_dump` (formato custom) do banco de produção, cifra com **age** e guarda o
arquivo `naya-AAAAMMDDTHHMMSSZ.dump.age` como artefato (retenção de 30 dias). Nada em texto claro vai para o disco.
Se o workflow falhar, o GitHub avisa por e-mail.

## O que fica onde (nada disso entra no repo)

| Item | Onde |
|---|---|
| `BACKUP_AGE_RECIPIENT` (chave **pública** `age1...`) | secret do GitHub Actions |
| `BACKUP_DATABASE_URL` (Session pooler do Supabase, porta 5432, IPv4) | secret do GitHub Actions |
| Chave **privada** do backup (`AGE-SECRET-KEY-...`) | gerenciador de senhas + cópia offline. Sem ela o backup não abre. |
| `NAYA_SECRET` de produção | gerenciador de senhas. Segredos cifrados no banco (ex.: tokens de canais) só abrem com ela; restaurar o banco sem ela perde esses segredos. |

## Configuração inicial (uma vez)

1. `brew install age && age-keygen -o naya-backup.key` — guarde o arquivo e a linha `# public key: age1...`.
2. GitHub → Settings → Secrets and variables → Actions: criar `BACKUP_AGE_RECIPIENT` (a chave pública) e
   `BACKUP_DATABASE_URL` (Supabase → Connect → Session pooler; use a senha do banco).
3. Rodar o workflow manualmente uma vez e conferir o artefato `backup-banco`.

## Restaurar (e testar a restauração)

Restaure sempre em um banco vazio/descartável (Supabase local, outro projeto), nunca por cima da produção sem decisão explícita.

```bash
# baixe o artefato (gh run download) e extraia; depois:
CONFIRMO_RESTAURAR=sim scripts/restaurar-backup.sh naya-....dump.age naya-backup.key postgresql://...destino
```

Requer `age` e `pg_restore` 17 (sem `pg_restore` no computador, rode-o dentro do contêiner: `age -d -i chave arquivo | docker exec -i <contêiner> pg_restore ...`, que também não deixa o dump em texto claro no disco).

**Restauração real validada em 09/10/2026** com o artefato de produção (run 37941549519): contêiner local com a imagem do Supabase Postgres 17.6, banco descartável, `pg_restore --no-owner --no-privileges --exit-on-error` com código 0 e 92 métricas (tabelas, RLS, políticas, funções, migrações, `auth.users` e linhas de cada tabela de `public`) iguais às da produção.

Cuidados aprendidos no ensaio:
- O dump traz o `pg_cron`, que só se cria no banco de `cron.database_name` (no Supabase, `postgres`). No destino de teste, ajuste antes: `alter system set cron.database_name = '<banco-de-teste>'` e reinicie o contêiner.
- O `--exit-on-error` não é transacional: se uma tentativa falhar, apague e recrie o banco de teste antes de repetir.
- Depois de restaurar, confira as contagens com consultas só de leitura contra a produção; a diferença de poucas linhas é normal se o banco mudou depois do backup.
- Sem a `NAYA_SECRET` de produção, os segredos cifrados da tabela `secrets` ficam ilegíveis. Guarde-a no gerenciador de senhas com o nome explícito `NAYA_SECRET — PRODUÇÃO` (não confundir com a chave de desenvolvimento).
- Formato dos segredos cifrados (F30): novas gravações são `v2.<kid>.<iv>.<tag>.<dados>`; os registros antigos continuam `v1` e são lidos normalmente. O `kid` identifica a chave que cifrou (hash curto da chave, não revela a chave). Restaurar um backup antigo (só v1) ou novo (v1 e v2) exige a `NAYA_SECRET` que cifrou cada um; durante uma rotação, a anterior fica em `NAYA_SECRET_PREVIOUS`. Não volte o deploy para um build anterior à PR #55 depois de haver registros v2: esse build não lê v2.
