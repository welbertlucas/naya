# Gateway do WhatsApp: infraestrutura e backup (F47)

Estado em 18/10/2026. **O compose está versionado e os scripts de backup e restauração existem e foram ensaiados num Postgres descartável.** **Ainda NÃO está em operação:** falta o token no Keychain, o primeiro envio real ao GitHub, o LaunchAgent diário, o alerta e o ensaio de restauração em outra máquina com a chave de verdade (ver "O que falta").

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

## Backup e restauração (scripts)

Decisões do dono de 18/10/2026: só o Postgres da Evolution, diário, cifrado com `age` (par **exclusivo do gateway**, separado do da F06), 7 cópias, custo adicional R$ 0, destino em GitHub Releases de um repositório **privado dedicado** (`welbertlucas/naya-gateway-backups`, Actions desligada, sem releases até o primeiro envio).

- **`scripts/gateway-backup.sh`** (`--dry-run [pasta]` gera e confere sem enviar): (1) passada de conferência, em que o dump sai de dentro do contêiner e é lido por `pg_restore --list` pelo pipe, e o índice precisa listar `evolution_api.Instance`, `Session` e os dados da `Session`; (2) segunda passada, em que o dump passa direto pelo `age` (só o arquivo cifrado chega ao disco do Mac); (3) confere formato age, tamanho e SHA-256; (4) envia o `.dump.age` e o `.sha256` ao release `backups`; (5) **confere o envio** (asset existe, `uploaded`, mesmo tamanho, mesma soma quando o GitHub informa); (6) só então apaga as cópias além das 7 mais novas. Duas passadas porque, com uma só, o `pg_restore --list` pode parar de ler antes do fim e truncar o arquivo cifrado em silêncio.
- **`scripts/gateway-restaurar.sh BACKUP.dump.age CHAVE.key [--keep]`:** sobe um `postgres:15` descartável (a mesma imagem do compose, por digest, `--rm`, sem porta, senha aleatória), decifra pelo pipe, `pg_restore --exit-on-error`, imprime só as contagens (`Instance`, `Session`, migrations). Funciona em qualquer máquina com Docker e `age`; não depende do Mac.
- **Chave pública** em `infra/gateway/backup-recipient.age.pub` (pode ficar no repositório: só cifra). A **privada** fica no gerenciador de senhas e numa cópia offline; nunca no Mac, no repositório, em log ou em chat.
- **Token do GitHub** (fino, só no repositório de backups, `Contents: read and write`, com validade): guardado no Keychain do Mac, nunca em arquivo nem em variável de ambiente permanente.

```bash
security add-generic-password -a "$USER" -s naya-gateway-backup-gh -w
```

### O que foi ensaiado (18/10/2026) e o que não foi

**Ensaiado**, num Postgres descartável com dados sintéticos e uma chave age temporária (nunca a do dono): dry-run (arquivo age válido, SHA confere, nenhum texto claro no arquivo, nenhuma sobra na pasta temporária); restauração correta (contagens iguais às da origem: `Instance` 3, `Session` 1, migrations 57); chave errada, arquivo truncado, arquivo que não é age e chave inexistente (todos saem com erro); a chave pública real do dono é aceita pelo script; chave privada no arquivo do destinatário é recusada sem vazar; token ausente falha antes de qualquer chamada; contêiner parado e `KEEP` menor que 2 são recusados. O envio, a conferência e a rotação foram ensaiados com um `gh` **simulado**: mantém 7 e apaga as 2 mais antigas com os `.sha256`; com soma ou tamanho divergente **nada é apagado**; sem release, cria e envia; o token não aparece em nenhuma saída.

**NÃO ensaiado** (precisa de decisão ou de ação do dono): envio real ao GitHub (não existe token nem release); se assets de release de repositório privado contam em alguma cota; o LaunchAgent; o comportamento com o Mac dormindo; a decifragem com a chave privada **real**; o teste de compatibilidade com o `bot_token` cifrado no Supabase (exige a `NAYA_SECRET`); o backup do contêiner **real** do gateway (nenhum backup dele foi gerado ainda).

### O que falta

1. O dono guarda a chave privada (gerenciador de senhas e cópia offline) e cria o token fino, guardando-o no Keychain.
2. Um primeiro envio real, medindo se o release mexe em algum medidor de cota do GitHub.
3. LaunchAgent diário (`StartCalendarInterval`; roda ao acordar se o Mac dormia; **não** roda com o Mac desligado). Enquanto o gateway estiver no Mac, nenhum agendador fora dele alcança o Postgres.
4. Alerta fora da Actions (a cota de minutos é compartilhada com o CI e o backup da F06): o mesmo padrão do `/api/health/backup` da F06 (batimento, endpoint e monitor externo).
5. Ensaio de restauração em **outra máquina**, com a chave de verdade, e a conferência por hash do token da instância contra o `bot_token` decifrado pela `NAYA_SECRET`.

### Verificações para considerar íntegro e restaurado

**Backup íntegro:** arquivo cifrado não vazio e `age` com código 0; a validação do conteúdo (`pg_restore --list`) feita **no pipe, antes de cifrar** (a chave privada não está no Mac); SHA-256 registrado; idade do último arquivo conferida; teste periódico de decifragem fora do Mac.

**Restauração bem-sucedida:** `pg_restore` com código 0 em banco descartável; contagens iguais às da origem (`Instance`, `Session`, migrations do Prisma); o token da instância bate, por hash, com o `bot_token` decifrado pela `NAYA_SECRET` (sem imprimir valores); a Evolution restaurada devolve `connectionState` coerente.

**Limite a registrar:** o backup do banco não garante que a sessão do WhatsApp continue válida depois de restaurar; se o WhatsApp a invalidar, o caminho é refazer o QR. Perda máxima de configuração: até 24 h.

## Decisões que ainda dependem do dono

Já feitas em 18/10/2026: repositório privado `welbertlucas/naya-gateway-backups` criado (Actions desligada) e par `age` do gateway gerado pelo dono (a chave pública está em `infra/gateway/backup-recipient.age.pub`). **Pendentes:** guardar a chave privada (gerenciador de senhas e cópia offline), criar o token fino e guardá-lo no Keychain, aprovar a instalação do LaunchAgent, onde fica o alerta e uma segunda máquina para o ensaio de restauração. A hospedagem fora do Mac depende da resposta da Evolution Foundation (F48) e da D08; não contratar VPS.
