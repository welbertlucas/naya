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

Requer `age` e `pg_restore` 17. Teste feito em 09/10/2026 com Postgres 17 em Docker: dump cifrado, restauração em
banco vazio, 1000/1000 linhas conferidas. **Falta o teste com o banco real**: repita o passo acima com o primeiro artefato de produção.
