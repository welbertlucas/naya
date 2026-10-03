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

## 6. Omnichannel (verificado na empresa de exemplo: WhatsApp, Instagram, chat do site e Telegram, inclusive o bot real)
- Canais com adaptador de envio hoje: **Telegram, WhatsApp, chat do site**. **Instagram e Messenger não enviam** mensagens automáticas.
- Hoje, lembrete e confirmação mandam pela **conversa mais recente do contato, de qualquer canal**. Se a mais recente for do Instagram (sem adaptador) o envio falha, mesmo que o cliente tenha conversa no Telegram. **Recomendação (precisa de aprovação, porque muda motor existente):** escolher a conversa mais recente **cujo canal consegue entregar** (adaptador, conectado, cliente com conta no canal). Valeria para as máquinas personalizadas e, depois, para lembrete/confirmação.
- A tela de criação mostra, por gatilho, o canal que será usado (`conversa_encerrada` usa a própria conversa; os demais, a conversa entregável mais recente) e avisa quando o cliente de exemplo não teria canal entregável.
- **WhatsApp:** a Meta só aceita texto livre até 24h depois da última mensagem do cliente; depois disso exige modelo de mensagem aprovado. Passos com atraso maior que 24h (ex.: "1 dia depois") **vão falhar no WhatsApp** sem modelos. v1: a tela avisa quando o atraso passa de 24h e a empresa tem WhatsApp; a falha aparece com o motivo no histórico. Modelos aprovados da Meta = fase própria (C.4).
- **Telegram:** sem janela de 24h, mas o cliente precisa ter iniciado conversa com o bot.
- **Chat do site:** a mensagem fica gravada e aparece quando a pessoa estiver com o chat aberto.

## 6.1 Integrações (Fase D, sem retrabalho)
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

## 11. Decisões que dependem de você
1. **Canal entregável:** aprova escolher a conversa mais recente cujo canal consegue entregar (e depois aplicar também a lembrete/confirmação)?
2. **Limites:** 20 máquinas ativas por empresa, 3 passos, 3 mensagens automáticas por contato por dia — servem como ponto de partida?
3. **WhatsApp além de 24h:** aceita que, no v1, esses passos apenas avisem e falhem com motivo claro, deixando os modelos aprovados da Meta para depois?
4. **Quem cria:** a permissão atual (Gerente e dono) basta?
