# Gateway do WhatsApp: infraestrutura e backup (F47)

Estado em 18/10/2026. **O compose está versionado; o backup do Postgres da Evolution AINDA NÃO está implementado** (desenho aprovado, ver "Plano" abaixo).

## O que roda hoje

`infra/gateway/docker-compose.yml` (projeto Docker `naya-ensaio`, no computador do dono; Fatia 1, empresa de teste). Três serviços, todos com imagem fixada por digest:

| Serviço | Imagem | Guarda dado? |
|---|---|---|
| `postgres` | `postgres:15` | **Sim.** A sessão do WhatsApp (tabela `Session`) e as instâncias (`Instance`, `Setting`, `Webhook`). |
| `redis` | `redis:7` | Só cache descartável (`CACHE_REDIS_SAVE_INSTANCES=false`). |
| `api` | `evolution-api:v2.3.7` | Volume `evoinstances` praticamente vazio (a sessão fica no Postgres). |

O gateway quase não grava mensagens (`DATABASE_SAVE_*` desligados): as conversas ficam no Supabase da Naya. **Perder o Postgres do gateway significa refazer o pareamento por QR, não perder conversas.** Só o Postgres precisa de backup.

### Subir

```bash
cd infra/gateway
cp .env.example .env      # preencha os dois valores (openssl rand -hex 32); o .env NUNCA entra no repositório
docker compose up -d
```

- A porta 8080 fica presa em `127.0.0.1`. A interface de gerenciamento do gateway nunca é aberta à internet.
- Não mude o `name:` do compose nem os nomes dos volumes: isso criaria volumes novos e esconderia o banco atual.
- O compose real, que já rodava, estava fora do repositório (`~/naya-ensaio-backup/`, que **não é um backup**, apesar do nome). Esta versão renderiza **idêntica** a ele (conferido com valores fictícios).

## O que NÃO está no dump do Postgres (guardar à parte)

- `AUTHENTICATION_API_KEY` (chave de administração global; a Naya a usa como `GATEWAY_ADMIN_KEY`, só no servidor) e `POSTGRES_PASSWORD`: vêm do `.env`. Sem a chave global, a restauração em outra máquina não administra a Evolution. Guardar no gerenciador de senhas.
- `NAYA_SECRET` de produção: o token de cada instância fica cifrado no Supabase (`bot_token`). Restaurar o Postgres da Evolution sem a `NAYA_SECRET` correta deixa os dois lados desalinhados. Ver `docs/BACKUP.md` (F06).

## Plano do backup (decisões do dono de 18/10/2026; NÃO implementado)

- **Conteúdo:** só o Postgres da Evolution, diário, `pg_dump --format=custom` feito dentro do contêiner (o Mac não tem `pg_dump`), cifrado com `age` pelo pipe, sem texto claro em disco.
- **Chaves:** par `age` **exclusivo do gateway** (separado do da F06). Chave pública no script; chave **privada** no gerenciador de senhas e em cópia offline, nunca no Mac nem no repositório.
- **Retenção:** 7 cópias válidas. Custo adicional R$ 0.
- **Destino previsto:** GitHub Releases em repositório privado dedicado (cada arquivo < 2 GiB, sem limite de total na documentação). A conta é GitHub Pro e os orçamentos de Packages, Git LFS e Actions são $0 com bloqueio, mas **a cota de assets de release em repositório privado ainda não foi medida**: só um envio real mostra. Plano B: Backblaze B2 (10 GB grátis; a exigência de cartão não está confirmada).
- **Agendamento:** LaunchAgent no Mac (`StartCalendarInterval`, roda ao acordar se o Mac dormia; **não** roda com o Mac desligado). Enquanto o gateway estiver no Mac, nenhum agendador fora dele alcança o Postgres.
- **Alerta:** fora da Actions (a cota de minutos é compartilhada com o CI e o backup da F06). Proposta: o mesmo padrão do `/api/health/backup` da F06 (batimento + endpoint + UptimeRobot).
- **Restauração em outra máquina, sem depender do Mac:** baixar o `.age`, decifrar com a chave privada pelo pipe, `pg_restore` num contêiner descartável `postgres:15` (mesmo digest), subir a Evolution 2.3.7 apontando para ele.

### Verificações para considerar íntegro e restaurado

**Backup íntegro:** arquivo cifrado não vazio e `age` com código 0; a validação do conteúdo (`pg_restore --list`) feita **no pipe, antes de cifrar** (a chave privada não está no Mac); SHA-256 registrado; idade do último arquivo conferida; teste periódico de decifragem fora do Mac.

**Restauração bem-sucedida:** `pg_restore` com código 0 em banco descartável; contagens iguais às da origem (`Instance`, `Session`, migrations do Prisma); o token da instância bate, por hash, com o `bot_token` decifrado pela `NAYA_SECRET` (sem imprimir valores); a Evolution restaurada devolve `connectionState` coerente.

**Limite a registrar:** o backup do banco não garante que a sessão do WhatsApp continue válida depois de restaurar; se o WhatsApp a invalidar, o caminho é refazer o QR. Perda máxima de configuração: até 24 h.

## Decisões que ainda dependem do dono

Criar o repositório privado e o token fino (só nesse repositório, `Contents: write`, com validade), gerar o par `age` do gateway e onde guardar a chave privada, instalar o LaunchAgent, onde fica o alerta e uma segunda máquina para o ensaio de restauração. A hospedagem fora do Mac depende da resposta da Evolution Foundation (F48) e da D08; não contratar VPS.
