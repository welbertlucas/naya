# Gateway do WhatsApp: infraestrutura e backup (F47)

Estado em 18/10/2026. **O compose está versionado, os scripts de backup e restauração existem e o PRIMEIRO BACKUP REAL foi gerado e enviado (18/10/2026 19:44 UTC).** O agendamento diário (LaunchAgent) está **preparado, mas NÃO instalado**. O **alerta do backup** está implementado em PR, mas **só passa a valer depois do token de leitura, da variável na Vercel e do monitor** (ver "Alerta do backup"). Falta ainda o ensaio de restauração com a chave de verdade em OUTRA máquina (o ensaio de 18/10/2026 foi no mesmo Mac, ver "O que falta").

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
- O compose real, que já rodava, estava fora do repositório (`~/naya-ensaio-backup/`, que **não é um backup**, apesar do nome). Esta versão renderiza idêntica a ele (conferido com valores fictícios), **com uma exceção**: o original dizia `restart: "no"`, mas em 19/10/2026 os três contêineres em execução estavam com `unless-stopped` (conferido por `docker inspect`; aplicado por fora do compose, quem e quando NÃO se sabe). O compose do repositório agora declara `unless-stopped`, para a política não voltar a "no" numa recriação. Cuidado: como o arquivo mudou em relação ao que criou os contêineres, o próximo `docker compose up -d` pode recriá-los (volumes preservados; NÃO verificado): faça-o só depois de um backup conferido.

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

**Primeiro backup REAL (18/10/2026, 19:44 UTC, autorizado pelo dono):** `scripts/gateway-backup.sh --dry-run` e depois o envio, no contêiner real `naya-ensaio-postgres-1` e com a chave pública real. Arquivo cifrado de 154.554 bytes (índice com 218 linhas), enviado ao release `backups` de `welbertlucas/naya-gateway-backups`. Conferido de forma independente: o asset baixado de volta tem a mesma soma que o GitHub informa (`digest`), o acesso sem login devolve 404, o repositório segue privado e sem Actions. O medidor de cobrança do GitHub continuou em 0 GB de 2 GB de armazenamento e $0 (a escala é em GB, então 151 KB não aparecem: o resultado é coerente com custo zero, não uma medição fina). A decifragem com a chave privada real **ainda não foi testada**.

**NÃO ensaiado** (precisa de decisão ou de ação do dono): o disparo agendado do LaunchAgent e a recuperação depois do sono (só dá para provar instalando no Mac do dono); a rotação de 7 cópias com o GitHub de verdade (só existe 1 cópia); a decifragem e a restauração com a chave privada **real**, em outra máquina; o teste de compatibilidade com o `bot_token` cifrado no Supabase (exige a `NAYA_SECRET`); se o release mexe em algum medidor de cota numa escala que apareça (hoje é 151 KB por dia).

### O que falta

1. **Instalar o LaunchAgent** (`scripts/gateway-backup-agent.sh install`), com a autorização do dono.
2. **Ativar o alerta** (ver a seção "Alerta do backup"): token de leitura, variável `GATEWAY_BACKUP_GH_TOKEN` na Vercel e monitor do UptimeRobot.
3. Ensaio de restauração em **outra máquina**, com a chave de verdade, e a conferência por hash do token da instância contra o `bot_token` decifrado pela `NAYA_SECRET`.
4. Acompanhar os primeiros dias: log, rotação até 7 cópias e o medidor do GitHub.

## Alerta do backup (F47) — implementado, ainda NÃO ativo

**O que detecta:** a **ausência de um backup válido e recente**, qualquer que seja a causa (agente não instalado ou descarregado, Mac desligado ou dormindo por dias, Docker parado, falha no dump, na cifragem, no checksum ou no envio). O alerta olha o **resultado**, o asset publicado no release, e não o estado do LaunchAgent nem a palavra do script. O **motivo** da falha fica no log do Mac (`~/Library/Logs/naya-gateway-backup.log`).

**Como funciona (sem migration):**
1. A cada rodada de 5 minutos do worker (`/api/cron/automations`, logo depois da conferência do gateway), `src/lib/gateway-backup-observer.ts` consulta o release `backups` de `welbertlucas/naya-gateway-backups` com um token **só de leitura** (`GATEWAY_BACKUP_GH_TOKEN`). Confere pelos metadados (arquivo `naya-gateway-AAAAMMDDTHHMMSSZ.dump.age` em estado `uploaded`, tamanho mínimo de 1.024 bytes, `.sha256` irmão publicado) e **baixa o `.sha256`** (105 bytes) para comparar com o `digest` que o GitHub calculou. Se o mais novo não confere, tenta os dois anteriores.
2. Grava, em `worker_heartbeats` (linha `gateway_backup`), a **data do último backup válido** (a data do arquivo, não a da consulta). Falhas gravam só o motivo, **nunca** a data.
3. `GET /api/health/gateway-backup` (pública, igual aos outros endpoints de saúde) devolve `200 {"ok":true,"gateway_backup":"ok"}` se a data tem menos de **36 h** e `503 {"ok":false,"gateway_backup":"error"}` se não (sem linha, velha, ou erro de leitura), sem mais nenhum detalhe. Ela **não chama o GitHub**: só lê a data guardada.
4. Um monitor do UptimeRobot nesse endereço, a cada 5 minutos, avisa por e-mail.

**Por que desse jeito:** se o GitHub cair, a data guardada continua valendo até envelhecer, sem alarme falso. Se o token vencer (90 dias) ou perder a permissão, nenhuma data nova é gravada e o alarme dispara quando o último backup envelhecer: **falha de forma segura, nunca em silêncio**. Independe da cota do Actions e do Mac. O limite de 36 h é o mesmo do backup da F06: com execução às 03:30, uma noite perdida não alarma e um dia inteiro sem backup, sim.

**O que NÃO detecta:** um backup válido na aparência, mas **indecifrável** (por exemplo, chave trocada) ou de um banco desatualizado. Isso só o ensaio periódico de restauração prova. Também não distingue a causa da falta de backup.

**Para ativar (ações do dono, nesta ordem):**
1. Criar o token **fino, só de leitura**: `Contents: Read-only`, só o repositório `naya-gateway-backups`, 90 dias (anotar a renovação). **Não** é o token do backup (esse tem escrita e fica no Keychain do Mac).
2. Guardá-lo no Keychain e levá-lo para a Vercel por pipe, sem passar pela área de transferência:

```bash
security add-generic-password -a "$USER" -s naya-gateway-observer-gh -w
```

```bash
security find-generic-password -a "$USER" -s naya-gateway-observer-gh -w | npx vercel env add GATEWAY_BACKUP_GH_TOKEN production
```

3. Fazer o deploy depois da variável existir (o endpoint fica em 503 até haver um backup observado).
4. Criar o monitor do UptimeRobot em `https://app.naya.ia.br/api/health/gateway-backup` (5 min, e-mail) e testar o e-mail.

**Validação controlada, sem tocar nos backups:** enquanto o LaunchAgent não estiver instalado, o último backup (18/10/2026 19:44 UTC) vai envelhecer e o endpoint deve passar a 503 às ~07:44 UTC de 20/10. Isso prova o alarme e o e-mail de ponta a ponta sem afetar nada. Depois, ao instalar o agente, o monitor volta ao verde. Os testes unitários cobrem o resto com GitHub e banco simulados.

**Ensaiado:** `tests/unit/f47-alerta-backup-gateway.test.ts` (54 testes) e, por mutação, a prova de que cada guarda pega a regressão: falha que grava data, token vazando em log ou em gravação, checksum divergente aceito e data da consulta no lugar da data do backup. **NÃO ensaiado:** a leitura real do release com o token novo (o token ainda não existe) e o e-mail do monitor.

## Agendamento diário (LaunchAgent) — preparado, NÃO instalado

Arquivos: `infra/gateway/launchd/br.ia.naya.gateway-backup.plist.template` e `scripts/gateway-backup-agent.sh`. É um **LaunchAgent do usuário** (nunca LaunchDaemon, nunca `sudo`): roda como você, na sua sessão, todo dia às **03:30** (horário do Mac), `RunAtLoad` desligado. O instalador copia só o script e a chave pública para `~/Library/Application Support/naya-gateway-backup/` (o agente não depende de qual branch está em `~/naya`), grava o plist em `~/Library/LaunchAgents/` e carrega em `gui/<UID>`. O log fica em `~/Library/Logs/naya-gateway-backup.log` e só tem linhas sem segredo.

```bash
scripts/gateway-backup-agent.sh render        # mostra o plist com o seu HOME e valida com plutil; não instala
scripts/gateway-backup-agent.sh install --dry-run   # lista o que faria; não altera nada
scripts/gateway-backup-agent.sh install       # instala (só quando o dono mandar)
scripts/gateway-backup-agent.sh status        # só leitura
scripts/gateway-backup-agent.sh uninstall     # descarrega e apaga o plist e a pasta instalada (o log fica)
```

Depois de mudar o script no repositório, rode `install` de novo (é idempotente). O `install` **não dispara backup**; para testar já: `launchctl kickstart gui/$(id -u)/br.ia.naya.gateway-backup` (envia um backup de verdade).

**O que acontece em cada situação (por desenho; o disparo agendado em si não foi ensaiado):**
- **Mac dormindo às 03:30:** o `StartCalendarInterval` roda o job quando ele acordar (documentação da Apple).
- **Mac desligado às 03:30:** pula o dia e espera o próximo horário. O alerta existe para isso.
- **Docker Desktop fechado:** o backup falha com "o contêiner ... não está rodando" e registra no log. **O Docker Desktop não abre sozinho no login** (`AutoStart: false`) e os contêineres têm `restart: unless-stopped` (compose e contêineres em execução, ver "Subir"): depois de reiniciar o Mac o gateway fica parado até alguém ABRIR o Docker Desktop; aberto ele, os contêineres voltam sozinhos (política conferida por `docker inspect`; o retorno depois de um reinício real NÃO foi ensaiado). Enquanto estiver parado, também não há o que copiar.
- **Token vencido (90 dias) ou ausente:** falha antes de enviar, com mensagem clara no log. Renovar o token e atualizar o item do Keychain.

**Ensaiado sem instalar** (18/10/2026): `render` com validação do `plutil`; `install --dry-run`, `status` e `uninstall --dry-run` com o HOME real (nada mudou: os mesmos LaunchAgents de antes, pasta não criada, agente não carregado); `install` e `uninstall` completos num HOME **falso** com o `launchctl` desligado (arquivos e permissões corretos, cópia idêntica ao repositório, plist apontando só para o HOME falso, log preservado); e a **cópia instalada** rodando num ambiente mínimo como o do launchd (sem `USER`, só o `PATH` do plist) gerou o mesmo dump cifrado de 154.554 bytes com soma válida. O script de backup agora cai para `id -un` quando `USER` não existe.

### Verificações para considerar íntegro e restaurado

**Backup íntegro:** arquivo cifrado não vazio e `age` com código 0; a validação do conteúdo (`pg_restore --list`) feita **no pipe, antes de cifrar** (a chave privada não está no Mac); SHA-256 registrado; idade do último arquivo conferida; teste periódico de decifragem fora do Mac.

**Restauração bem-sucedida:** `pg_restore` com código 0 em banco descartável; contagens iguais às da origem (`Instance`, `Session`, migrations do Prisma); o token da instância bate, por hash, com o `bot_token` decifrado pela `NAYA_SECRET` (sem imprimir valores); a Evolution restaurada devolve `connectionState` coerente.

**Limite a registrar:** o backup do banco não garante que a sessão do WhatsApp continue válida depois de restaurar; se o WhatsApp a invalidar, o caminho é refazer o QR. Perda máxima de configuração: até 24 h.

## Decisões que ainda dependem do dono

Já feitas em 18/10/2026: repositório privado `welbertlucas/naya-gateway-backups` criado (Actions desligada) e par `age` do gateway gerado pelo dono (a chave pública está em `infra/gateway/backup-recipient.age.pub`). **Pendentes:** guardar a chave privada (gerenciador de senhas e cópia offline), criar o token fino e guardá-lo no Keychain, aprovar a instalação do LaunchAgent, onde fica o alerta e uma segunda máquina para o ensaio de restauração. A hospedagem fora do Mac depende da resposta da Evolution Foundation (F48) e da D08; não contratar VPS.
