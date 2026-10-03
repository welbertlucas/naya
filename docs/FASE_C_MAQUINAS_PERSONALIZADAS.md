# Fase C — Máquinas criadas pelo usuário (planejamento técnico)

Status: **planejamento, nada implementado** (2026-10-02). Depende das Fases A e B, já em produção (quadro de Máquinas e NPS que escolhe a pesquisa).

## Decisões já aprovadas
- Tipo novo `personalizada`: nunca reaproveita os tipos de sistema (`lembrete`, `confirmacao`, `encerramento`, `nps`, `falta_deteccao`).
- Gatilhos iniciais (lista fechada): **agendamento criado, compareceu, faltou, cancelou, conversa encerrada, aniversário**.
- **Sem exclusão física como ação principal.** Arquivar preserva o histórico; restaurar fica previsto.
- Camadas do quadro: Antes do atendimento / Durante a conversa / Depois do atendimento / Relacionamento / Integrações.
- Custo de infraestrutura zero: o agendador atual (`pg_cron` → `/api/cron/automations`) executa tudo.
- A Naya é omnichannel: toda máquina diz por qual canal envia.

## 1. O que já existe e será reaproveitado
| Peça | Onde | Uso na Fase C |
|---|---|---|
| `automations` + `automation_runs` | base + migrations 20261101–20261124 | mesma tabela, `kind = 'personalizada'`, `managed = false` |
| Reivindicação atômica | `claim_automation_runs` (`for update skip locked`) | sem mudança |
| Guardas de envio | `processMessage` em `src/lib/automations.ts` | extrair para funções compartilhadas: descadastro, silêncio, horário de funcionamento, reconferência na hora do envio |
| Entrega e motivo de falha | `deliverToChannel`, `whyNotDelivered` | sem mudança |
| Variáveis e prévia | `contactVars`, `renderTemplate`, `AutomationTextField` | sem mudança |
| Quadro, estatísticas, histórico | `/maquinas`, `automation_stats` | cartões das personalizadas entram na camada escolhida |
| Proteções | `automations_protect_managed`, RLS "alterar", restritivas de insert | estendidas (seção 5) |

## 2. Modelo de dados proposto (1 migration principal)
### `automations` (colunas novas, todas anuláveis para os tipos de sistema)
- `trigger_event text` — um de: `agendamento_criado`, `compareceu`, `faltou`, `cancelou`, `conversa_encerrada`, `aniversario`.
- `layer text` — `antes | durante | depois | relacionamento | integracoes` (em qual coluna do quadro aparece).
- `description text` (até 300) e `cooldown_days int not null default 0` (no máximo uma execução por contato nesse intervalo).
- `stop_when text[]` — v1: `respondeu`, `agendamento_mudou` (parar se o cliente respondeu / se o agendamento deixou de valer).
- `archived_at timestamptz`, `archived_by_name text`, `created_by_name text`, `updated_by_name text`, `updated_at timestamptz`.
- `source text not null default 'usuario'` — `usuario | modelo | integracao` (a Fase D usa `integracao`).
- `kind` ganha `'personalizada'` no check. Constraints: `personalizada` exige `trigger_event`, `layer` e `managed = false`; tipos de sistema exigem `trigger_event is null`.
- `steps jsonb`: até **3 passos**, `[{ "delay_minutes": 1440, "anchor": "evento" | "horario_agendamento", "text": "…" }]`. `delay` negativo só com `anchor = horario_agendamento` (ex.: 2h antes).

### `automation_runs`
- `event_key text` — identifica o fato que originou a execução (id do agendamento, id da conversa, `aniversario:2027`).
- Índice único novo `(automation_id, contact_id, event_key, step) where event_key is not null`. Os índices atuais (`appointment_step`, `conversation_step`) **não** servem: o aniversário não tem agendamento nem conversa e colidiria todo ano (verificado nos índices reais).
- Os tipos de sistema não mudam (`event_key` fica nulo).

### Arquivar em vez de apagar
- Arquivar = `archived_at` preenchido, `active = false` e as execuções `agendado` dessa máquina viram `cancelado` ("Máquina arquivada"). O histórico permanece.
- Restaurar (futuro) = limpar `archived_at`; a máquina volta **desligada**.
- Apagar de verdade: **proibido para a sessão** (policy restritiva de `delete` com `using (false)` em `personalizada` também). Só manutenção por serviço, ou a cascata ao excluir a empresa. Isso elimina o risco do `on delete cascade` de `automation_runs` apagar o histórico.

## 3. Como cada gatilho dispara
Mesmo padrão dos gatilhos atuais (banco cria as execuções; o motor só as processa).
| Gatilho | Fonte | Evento | `event_key` |
|---|---|---|---|
| agendamento criado | trigger `AFTER INSERT` em `appointments` | nasce marcado/confirmado | id do agendamento |
| compareceu / faltou / cancelou | trigger `AFTER UPDATE OF status` em `appointments` | status mudou **para** o valor (`old.status <> new.status`) | id do agendamento |
| conversa encerrada | trigger `AFTER UPDATE OF status` em `conversations` | virou `encerrada` | id da conversa |
| aniversário | função diária `schedule_birthday_runs()` por `pg_cron` (1×/dia, horário da empresa) | `contacts.birthday` = hoje | `aniversario:AAAA` |

- Cada trigger busca `automations where client_id = … and kind = 'personalizada' and trigger_event = X and active and archived_at is null` (com `managed` e `kind` explícitos — o mesmo endurecimento da Fase B).
- Os passos são **criados na hora do evento** (uma execução por passo, `due_at = evento + delay`), como no encerramento atual. Editar o texto depois afeta os envios pendentes (o motor lê o texto na hora, igual hoje); editar atraso/gatilho **não** reescreve execuções já criadas — fica explícito na tela.
- Se o agendamento é remarcado, os passos com `anchor = horario_agendamento` são recalculados pelo mesmo `on conflict … do update` já usado no lembrete.

## 4. Motor: `processCustom`
Extrair de `processMessage` os blocos compartilhados (sem mudar comportamento dos tipos de sistema):
1. Máquina ainda ligada e não arquivada, senão pula ("Máquina desligada." / "arquivada").
2. Descadastro → pula. Silêncio global → adia. Horário de funcionamento só para passos ligados a agendamento.
3. **Reconferência por gatilho** (nunca confiar só no `due_at`): `agendamento_criado` com âncora no horário → agendamento ainda marcado/confirmado e no futuro; `faltou`/`compareceu`/`cancelou` → o agendamento ainda está nesse status; `conversa_encerrada` → conversa ainda encerrada (cliente não reabriu).
4. `stop_when`: cliente respondeu depois do evento → pula; `cooldown_days` → pula se o contato já recebeu esta máquina no período.
5. **Teto global por contato** (v1: no máximo 3 mensagens automáticas por contato por dia, somando todas as máquinas) — evita spam por várias máquinas juntas.
6. Canal e entrega (seção 6) com `whyNotDelivered` para o motivo exato.
7. Passo seguinte já existe como execução própria; nada a encadear.

## 5. Segurança, RLS e permissões
- Permissão: a mesma `automacoes` (rótulo "Máquinas"). Criar, editar, ligar/desligar e arquivar exigem `has_perm(client_id, 'automacoes')`.
- Políticas atuais mantidas: restritiva "não cria de sistema" (`not managed`) e "tipos de sistema nascem do sistema". `personalizada` passa nas duas.
- Novo: o `kind` é **imutável** em qualquer linha (trigger `before update`), para ninguém transformar uma personalizada em tipo de sistema ou o contrário; `managed` já é imutável.
- Novo: policy restritiva de `delete` (sem exclusão física pela sessão) e `check` de limites (máx. **20 máquinas ativas por empresa**, 3 passos, texto até 1.000 caracteres, nome até 80).
- Cada coluna nova entra no teste de isolamento entre empresas e no snapshot da RLS; tabela nenhuma é criada, então o snapshot só muda se a matriz mudar.
- Auditoria: `created_by_name` / `updated_by_name` (padrão do projeto).

## 6. Canais das Máquinas (arquitetura revisada — proposta, aguardando aprovação)
Revisão pedida: **sem "todos os canais"**. Canais de envio das Máquinas = **WhatsApp, Telegram e E-mail**. Instagram, Messenger e chat do site **não** são opções de envio das Máquinas neste momento.

### 6.1 Seleção de canais
- `automations.channels text[]` — subconjunto de `{whatsapp, telegram, email}` (check no banco; vazio não é permitido para `personalizada`). **Ligar uma máquina exige ao menos um canal.**
- Cada tipo de máquina declara em código os canais permitidos (`allowedChannels`): lembrete/confirmação/NPS aceitam os três; **encerramento por inatividade** fica só nos canais de chat da própria conversa (aviso de cortesia de uma conversa não faz sentido por e-mail); `falta_deteccao` não envia nada.
- Máquinas de sistema existentes: `channels = null` significa **comportamento atual (canal da conversa), sem mudança**. A seleção explícita entra para elas só depois, como etapa própria, com padrão que preserva o comportamento atual.

### 6.2 Envio simultâneo (fan-out)
- Na criação do evento, o gatilho do banco cria **uma execução por passo e por canal** (`automation_runs.channel`), todas com o mesmo `due_at`.
- Cada execução é reivindicada e processada **de forma independente** (o mesmo `claim_automation_runs`): se o Telegram falhar, o WhatsApp não é afetado. O histórico mostra **cada tentativa separadamente**, com canal, situação e motivo.
- Alcançabilidade é verificada **na hora do envio**, por canal: WhatsApp (canal conectado + telefone do contato + dentro da janela de 24h ou modelo aprovado), Telegram (cliente já iniciou conversa com o bot), E-mail (contato tem e-mail, não saiu da lista e o envio está configurado). Cliente inalcançável por um canal vira **"pulada"** com o motivo; erro real do provedor vira **"falhou"**.
- Idempotência: índice único `(automation_id, contact_id, event_key, step, channel)`.
- `stop_when: respondeu` considera resposta em **qualquer canal**: se o cliente respondeu pelo Telegram, os próximos passos pendentes no WhatsApp também são pulados.
- Teto diário por contato **por canal**. O silêncio global e o descadastro valem para todos os canais.
- Aviso na tela: com mais de um canal marcado, quem estiver em todos recebe a mensagem em cada um.

### 6.3 E-mail: mesma Máquina, configuração própria
Avaliação técnica: o e-mail **não** tem a mesma lógica de uma mensagem de chat.
| Aspecto | WhatsApp / Telegram | E-mail |
|---|---|---|
| Campos | só a mensagem | **assunto obrigatório** + corpo em HTML |
| Conversa | grava em `messages` na conversa do canal | não há conversa; resposta vai para o e-mail da empresa |
| Janela / regras | 24h (WhatsApp), cliente precisa ter iniciado (Telegram) | descadastro obrigatório no rodapé, reputação do domínio |
| Estado de entrega | recibos do canal | só o provedor (Resend), rejeição/spam por webhook (futuro) |
| Infraestrutura | já conectada | **ainda não configurada em produção** (ver seção 6.5) |
**Decisão recomendada:** e-mail na **mesma Máquina** (mesmos gatilho, tempo e passos), mas como **bloco próprio**: por passo, `email_subject` e `email_text`, dentro do próprio `steps jsonb` (sem coluna nova). O texto do e-mail **não é o mesmo campo** do chat; ao marcar E-mail pela primeira vez a tela oferece "copiar do texto do chat" como ponto de partida. O visual é um **template fixo** da Naya com as cores/logo do Kit da marca (como o e-mail do resumo diário, HTML com estilos inline), com rodapé da empresa e link de descadastro. Sem editor de layout.

### 6.4 Efeito no modelo atual
| Tabela | Mudança | Impacto nas Máquinas existentes |
|---|---|---|
| `automations` | `channels text[]` (+ as colunas da seção 2) | nenhum: `null` = comportamento atual |
| `automation_runs` | `channel text`, `event_key text`, `provider_id text` (id do provedor, p.ex. Resend) | nenhum: nulos nas execuções de sistema; índices atuais ficam |
| `contacts` | possivelmente `email_opted_out_at` (hoje `opted_out_at` é geral) | nenhum |
| `conversations` | uma conversa por (contato, canal) é criada/reaproveitada ao enviar por WhatsApp/Telegram sem conversa prévia | aparece em Conversas com só mensagem de saída: o "aguardando resposta" não pode contá-la |
| Código | `deliverToContact(contato, canal, mensagem)` novo (acha ou cria a conversa/identidade); `deliverEmail`; `deliverToChannel` não muda | os 5 processadores de sistema não mudam |
| API/rotas | rota pública de descadastro de e-mail (`/sair-email/<token assinado>`, entra em `PUBLIC_PATHS`); sem API externa nova | nenhum |
Banco: **sim** (colunas e índices acima, 1 migration). API: **não** há API externa nova; há uma rota pública e a configuração do Resend.

### 6.5 Pré-requisitos e achados de produção (verificados em 2026-10-02/03)
1. **O agendador não autentica em produção.** Todas as chamadas do `pg_cron` às rotas `/api/cron/*` voltam **401** (150 de 150 no período guardado pelo banco), e o `CRON_SECRET` não aparece entre as variáveis de **Produção** da Vercel (o segredo existe no cofre do Supabase). Efeito: nenhuma Máquina de sistema envia, a fila de mensagens da IA e o resumo diário não rodam. Fila parada: 4 execuções de máquinas (a mais antiga de 26/09) e 6 mensagens da IA (29/09). Corrigir isso é **pré-requisito de tudo** (inclusive de testar a Fase C em produção).
2. **E-mail não está configurado em produção:** `RESEND_API_KEY` existe só em Preview/Development e não há `RESEND_FROM`. O remetente padrão (`onboarding@resend.dev`) do Resend só entrega ao dono da conta. Para e-mail a clientes: chave de produção + domínio verificado (SPF/DKIM) + `RESEND_FROM` + limites do plano (a chave é única da Naya: um teto diário por empresa evita que uma empresa esgote a cota das outras).
3. **WhatsApp:** o adaptador só envia texto livre; **não há envio de modelo aprovado**. Mensagem iniciada pela empresa (cliente sem conversa recente, ou passo com atraso > 24h) é recusada pela Meta. Hoje as identidades de WhatsApp/Telegram só nascem quando o cliente escreve; contato cadastrado só com telefone não tem identidade.
4. **Telegram:** funciona (bot real conectado), mas só alcança quem já iniciou conversa com o bot.

## 6.6 Integrações (Fase D, sem retrabalho)
- Gatilho de integração = `trigger_event` com prefixo `integracao.` (ex.: `integracao.evo.cobranca_atrasada`), `source = 'integracao'`, `layer = 'integracoes'`.
- O Naya Connect (poll, sem barramento) grava o fato como uma execução com `event_key` do provedor (id da cobrança); o motor e as guardas são os mesmos. A tela só passa a listar os gatilhos que a empresa tem conectados.

## 7. Telas
- Quadro: botão **Nova máquina**; cartões das personalizadas na camada escolhida (selo "criada por você"); filtro **Arquivadas**.
- Criar/editar (uma página, reaproveitando `AutomationTextField` por passo): nome, camada, gatilho (lista de 6), passos (atraso + mensagem + botões de inserir + prévia), "parar quando", cooldown, canal que será usado, aviso do WhatsApp. Nasce **desligada**.
- Ações: ligar/desligar, **arquivar** (com confirmação e explicação: "o histórico fica guardado"), restaurar (C.4).
- Modelos prontos (um clique cria a mesma linha, `source = 'modelo'`): Aniversário, Cuidado pós-atendimento (compareceu + 1 dia), Recuperação de falta, Cancelou: oferecer remarcar. Textos neutros em canal (nada de "WhatsApp" no texto).

## 8. Riscos e mitigações
| Risco | Mitigação |
|---|---|
| Spam por várias máquinas ao mesmo contato | teto diário por contato, cooldown, silêncio global, máx. 20 máquinas ativas |
| Mensagem fora de contexto (cliente já respondeu, agendamento mudou) | reconferência por gatilho + `stop_when`; passos sempre reconferidos na hora |
| Colisão de chaves únicas (aniversário anual, vários eventos do mesmo contato) | `event_key` + índice único novo |
| Histórico perdido ao apagar | sem delete pela sessão; arquivar cancela só o futuro |
| Personalizada virar tipo de sistema (ou o contrário) | `kind` imutável, check por tipo, políticas restritivas |
| Gatilho disparar para a máquina errada | busca sempre por `kind = 'personalizada'` + `trigger_event` + ativa + não arquivada |
| Canal sem adaptador ou janela do WhatsApp | seleção por canal entregável, aviso na criação, motivo exato no histórico |
| Carga: um evento com muitas máquinas | no máximo 3 passos × 20 máquinas por evento; índices parciais; processamento em lote já existente |
| Quebrar os tipos de sistema | nenhuma alteração nos 5 processadores; extração das guardas coberta pelos testes atuais (lembrete, confirmação, encerramento, NPS) |

## 9. Testes
- Integração: cada gatilho cria execuções só para máquinas `personalizada` ativas e não arquivadas; idempotência (mesmo evento 2×); remarcar recalcula; arquivar cancela o futuro e mantém o histórico; sessão não apaga; `kind` imutável; limites; isolamento entre empresas e permissões (Gerente sim, Recepção não); snapshot da RLS.
- Unitários: regras puras (validação de passos, atrasos, reconferência por gatilho, teto diário, cooldown).
- Regressão: os testes atuais de lembrete, confirmação, encerramento, NPS e falta passam sem edição.

## 10. Faseamento sugerido
| Etapa | Entrega | Migration |
|---|---|---|
| **C.1** | colunas e constraints, `event_key`, `kind` imutável, sem delete pela sessão; gatilhos de agendamento e conversa; `processCustom` com 1 passo; criar/editar/arquivar; nasce desligada | sim |
| **C.2** | até 3 passos, `stop_when`, cooldown, teto diário por contato | pequena |
| **C.3** | aniversário (função diária no `pg_cron`) | sim |
| **C.4** | modelos prontos, restaurar arquivadas, WhatsApp com modelos aprovados | depende |
| **D** | gatilhos de integração (Naya Connect) | depende |

## 11. Decisões pendentes (nenhuma das respostas anteriores está aprovada; primeiro fechar a arquitetura de canais)
1. **Pré-requisito do agendador:** corrigir o `CRON_SECRET` de produção antes da Fase C (e o que fazer com a fila parada).
2. **Canais:** aprova WhatsApp/Telegram/E-mail com seleção por máquina, fan-out por canal e `channels = null` preservando as máquinas atuais?
3. **E-mail:** aprova bloco próprio (assunto + texto) com template fixo, e quando configurar Resend/domínio?
4. **WhatsApp fora da janela:** v1 avisa e falha com motivo; modelos aprovados da Meta ficam para depois?
5. Limites iniciais, quem cria máquinas e a escolha de canal entregável (itens da primeira versão do plano) — só depois dos itens acima.
