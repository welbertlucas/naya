# Fase C.2 — E-mail + E-mail Marketing

Status: **implementada localmente (2026-10-03), sem `db push`, sem commit, sem deploy.** Migration `20261127000001_email_marketing.sql`.

## O que é
Infraestrutura de e-mail reutilizável (remetente por empresa, templates, descadastro) + um tipo novo de máquina, **E-mail Marketing** (`automations.kind = 'email_marketing'`). Não é um sistema de campanhas à parte: usa `automations` (a máquina) e `automation_runs` (um registro por contato e por rodada, `channel = 'email'`, `event_key` = id da execução).

## Decisões de arquitetura
| Tema | Decisão |
|---|---|
| Tipo | `kind = 'email_marketing'`, `channels = {email}`, sem gatilho/camada. As de sistema e as personalizadas de chat (C.1) não mudam. |
| Rodadas | Tabela `email_marketing_executions` (só o serviço escreve). Ao ligar, a tela marca `next_run_at`; o agendador abre a rodada, resolve o público **de novo** e cria uma linha por contato (`agendado`, ou já `pulado` com o motivo). |
| Fila própria | `claim_email_marketing_runs` (e-mail) separada de `claim_automation_runs`, que passou a **ignorar** `channel = 'email'`. Motivo: uma rodada de milhares de contatos não pode ocupar o lote de lembrete/confirmação. |
| Reconferência | A cada envio: máquina ligada/não arquivada, template ativo, remetente, descadastro, e-mail válido, **filtros de novo**, silêncio, teto diário, frequência, variáveis. |
| Público | Reaproveita `applyConditions` do Radar (`contact_crm`) + `days_since_attendance_lte` (campo novo, opcional) + data de cadastro conferida em código. |
| Remetente | `client_email_settings` por empresa. O domínio do From tem de estar em `EMAIL_ALLOWED_FROM_DOMAINS`. Em domínio **compartilhado** (`EMAIL_SHARED_DOMAIN`; se vazio, todos) o endereço é sempre `<slug-da-empresa>@dominio`; domínio próprio autorizado tem endereço livre. Conferido ao salvar, ao ligar e a cada envio. Domínio próprio *por empresa* (quem pode usar qual) ainda não existe: hoje todo domínio fora do compartilhado, se listado, vale para qualquer empresa. |
| Templates | `email_templates`; "Padrão da Naya" criado por trigger em `clients` (e para as empresas existentes), editável, "Restaurar original", sem desativar/arquivar. Sem apagar. |
| Descadastro | `contacts.email_opted_out_at`, link assinado (HMAC + `NAYA_SECRET`), página `/sair-email/<contato>` (confirma com botão) e POST de clique único (`/api/email/descadastro`, RFC 8058). Separado do "sair" do chat. Quem digitou "sair" também **não** recebe marketing. |
| Limites | 20 máquinas de e-mail ligadas/empresa (banco); 500 e-mails/dia/empresa; 5.000 contatos/rodada; 1 e-mail de marketing por contato a cada 3 dias (qualquer máquina); intervalo por máquina (padrão 30 dias). Separados dos limites de chat da C.1. |
| Idempotência | Índice único por rodada/contato; `Idempotency-Key = naya-mkt-<run id>` no Resend. |

## Filtros suportados (dados que já existem)
Não vem há X dias · última visita há até X dias · visitou e não voltou (visitas ≥ 1 + não vem há) · sem contato há X dias · aniversário em até X dias · etiquetas · situação do cliente (novo, em follow-up, qualificado, agendado, cliente, perdido) · data de cadastro (últimos X dias / há mais de X dias) · mínimo de visitas.

## Serviço desligado por padrão
O envio só liga com **tudo** configurado: `RESEND_API_KEY`, `EMAIL_ALLOWED_FROM_DOMAINS`, `EMAIL_SHARED_DOMAIN` (dentro da lista), `NAYA_SECRET` e `NEXT_PUBLIC_SITE_URL`. Faltando qualquer um: a tela mostra “Serviço de e-mail ainda não ligado”, nenhuma máquina liga, nenhuma rodada abre, a fila não é tocada e nada é enviado (sem erro no servidor). Templates e máquinas continuam podendo ser criados e editados. Ao configurar as variáveis (e fazer redeploy), o recurso passa a funcionar sem mudar código.

## Pendências (dado que o sistema ainda não tem — não foi criada integração paralela)
- **Unidade** (filial): não existe `unit`/`branch` no banco.
- **Status do cliente** como campo próprio: usa-se a "situação" calculada do Radar (`pipeline_stage`).
- **Bounce/spam (Resend webhook)**: e-mail devolvido ou marcado como spam ainda não suprime o contato automaticamente.
- **Consentimento (`consent_at`)** não é exigido; hoje só valem e-mail válido, não descadastrado e sem "sair". Decisão de produto/LGPD pendente.
- **Vazão**: o agendador roda a cada 5 min e cada ciclo envia por até ~40 s, em sequência (~3 e-mails/s). Para volumes grandes, trocar para o envio em lote do Resend (`batch.send`) e/ou rodar a rota com mais frequência.
- Recorrência com aniversário como gatilho de Máquina de Relacionamento = C.3 (fora de escopo).

## O que configurar fora do código (Resend / Vercel)
1. Resend → **Domains**: adicionar e **verificar** o domínio (SPF/DKIM; DMARC recomendado). Ex.: `mail.nayaia.ai`.
2. Vercel (Produção): `RESEND_API_KEY` (hoje só em Preview/Dev), `EMAIL_ALLOWED_FROM_DOMAINS=mail.nayaia.ai` (lista separada por vírgula) e `EMAIL_SHARED_DOMAIN=mail.nayaia.ai`, `NAYA_SECRET` (já existe), `NEXT_PUBLIC_SITE_URL` (já existe). `RESEND_FROM` continua só para o resumo diário.
3. Cada empresa define o remetente em Configurações → E-mail (o From precisa ser desse domínio).
4. Depois do `db push`, nenhum cron novo: a rota `/api/cron/automations` (a cada 5 min) já abre as rodadas e envia a fila de e-mail.

## UX de Máquinas: canal por passo e e-mail em passo (migration 20261128000001)
- **Abas:** Quadro (5 camadas, sem o bloco genérico de canais) e E-mail Marketing. Relacionamento e Integrações só viram aba quando houver funcionalidade própria.
- **Canal por passo:** cada passo escolhe WhatsApp, Telegram e/ou E-mail (`steps[i].channels`). Passo sem `channels` (máquinas antigas) continua saindo por todos os canais da máquina; máquinas de sistema não mudam. A máquina guarda a união dos canais dos passos.
- **E-mail num passo:** usa um template da empresa (`steps[i].email_template_id`), sem editor dentro da Máquina. O template é o mesmo do E-mail Marketing; as variáveis de atendimento ({servico}, {profissional}, {data}, {hora}) só valem em máquinas de atendimento e são conferidas por uso. Passo só de e-mail não tem texto de chat.
- **Template desativado:** não se escolhe nem liga; com a máquina ligada, o passo de e-mail fica “pulado — Template desativado” e os outros canais seguem. A tela do template lista as máquinas que o usam (marketing e passos).
- **Motor:** o e-mail de passo vai pela fila de e-mail, **antes** das rodadas de marketing. Vale a reconferência do gatilho, descadastro (`email_opted_out_at`, com link no rodapé), silêncio, teto de 3 por contato/dia e variáveis; não valem os filtros de público nem a frequência do marketing, e o teto diário da empresa não adia estes. Serviço de e-mail desligado: o passo de e-mail é pulado com o motivo; a fila de marketing fica intacta.
- **Categoria futura:** e-mail operacional/transacional terá regras próprias (hoje todo e-mail de Máquina respeita o descadastro).
