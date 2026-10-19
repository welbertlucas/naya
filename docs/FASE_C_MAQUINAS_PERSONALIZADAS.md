# Fase C — Máquinas criadas pelo usuário · desenho final

Status: **C.1 em produção** (migrations 20261125 a 20261128 aplicadas, inclusive o e-mail por passo); **C.2** ver `FASE_C2_EMAIL_MARKETING.md` (não vai como bloco de e-mail dentro das máquinas de chat, e sim como máquinas de E-mail Marketing); **C.3 e C.4 (F40) concluídas**: `stop_when` e `cooldown_days` (migration 20261208000001), gatilho de aniversário (20261209000001), modelos prontos e o follow-up de contatos sem agendamento como máquina de sistema, com dias configuráveis e padrão 1, 3 e 7 (20261210000001); `anchor` e tetos adicionais não foram feitos; P.1 (foto de perfil do Telegram) **não será feita**: o Telegram foi encerrado em 08/10/2026 (F49). Desenho aprovado em 2026-10-03. Revisão em 19/10/2026 (F43): ver as notas "Atualizado em 19/10/2026" abaixo; o restante do texto é o desenho original, mantido como registro. Fases A e B já estão em produção.

## 0. Pré-requisitos de produção
| Item | Situação |
|---|---|
| Agendador (`CRON_SECRET`) | **Resolvido em 2026-10-03.** Segredo configurado na Vercel Produção; as 10 pendências antigas foram canceladas antes; o `pg_cron` passou de 401 para 200 já no primeiro ciclo. |
| E-mail (Resend) | **Resolvido** (atualizado em 19/10/2026). O domínio de envio `envio.naya.ia.br` está verificado no Resend com SPF e DKIM, e o e-mail de teste do domínio foi entregue em 04/10/2026 (ver `FALTA.md`). Em 19/10/2026 as variáveis `RESEND_API_KEY`, `RESEND_FROM`, `EMAIL_ALLOWED_FROM_DOMAINS` e `EMAIL_SHARED_DOMAIN` existem na Vercel Produção (conferido só pelo NOME; os valores são segredos e não foram lidos). A cota gratuita do Resend é global da plataforma (F21: 100 por dia e 3.000 por mês). O texto original dizia "Pendente: a chave só existia em Preview/Development". |
| WhatsApp fora da janela de 24h | Sem envio de modelo aprovado. A primeira versão avisa e falha com motivo (ver 4.4). |

## 1. Decisões aprovadas
- Tipo novo `personalizada`; gatilhos: **agendamento criado, compareceu, faltou, cancelou, conversa encerrada, aniversário**.
- **Arquivar, não apagar**: preserva o histórico; restaurar previsto.
- Camadas do quadro: Antes do atendimento / Durante a conversa / Depois do atendimento / Relacionamento / Integrações.
- **Canais das Máquinas: WhatsApp, Telegram e E-mail** (um ou mais por Máquina). Instagram e Messenger ficam fora. **(Atualizado em 19/10/2026: o Telegram foi encerrado em 08/10/2026, F49, e o histórico fica só para consulta, sem envio nem nova conexão. Hoje os canais de envio são WhatsApp e E-mail; o texto do desenho original é mantido como registro.)**
- Envio **independente por canal**, no **mesmo horário**; falha de um canal não impede os outros; **histórico individual por canal**; aviso na tela quando houver mais de um canal.
- **Máquinas de sistema existentes não migram** para `channels` explícitos até a Fase C estar pronta e testada (`channels = null` = comportamento atual).
- **E-mail**: mesma Máquina, com configuração própria e **templates reutilizáveis** com layout fixo da Naya (sem editor visual complexo).

## 2. Modelo de dados
### `automations` (colunas novas; nulas nas máquinas de sistema)
`trigger_event`, `layer`, `description`, `channels text[]` (⊆ `{whatsapp, telegram, email}`; obrigatório e não vazio em `personalizada`), `stop_when text[]` (`respondeu`, `agendamento_mudou`), `cooldown_days`, `archived_at`/`archived_by_name`, `created_by_name`/`updated_by_name`/`updated_at`, `source` (`usuario | modelo | integracao`).
- `kind` ganha `'personalizada'`. Checks: `personalizada` exige `trigger_event`, `layer`, `channels`, `managed = false`; tipos de sistema exigem `trigger_event is null`. `kind` passa a ser imutável.
- `steps jsonb` (até 3): `{ delay_minutes, anchor: "evento" | "horario_agendamento", text, email_template_id? }`. `text` é o texto de chat (WhatsApp/Telegram). O e-mail **não usa** `text`: usa o template escolhido.

### `automation_runs` (colunas novas; nulas nas execuções de sistema)
`channel text`, `event_key text`, `provider_id text` (id do provedor, p.ex. Resend).
- Índice único novo `(automation_id, contact_id, event_key, step, channel) where event_key is not null`. Os índices atuais não servem (verificado): sem `event_key` o aniversário colidiria todo ano.

### `email_templates` (tabela nova — ver seção 5)
### `client_settings` (colunas novas): `email_from_name`, `email_reply_to` (para onde vão as respostas do cliente).
### `contacts`: `email_opted_out_at` (descadastro de e-mail; decisão em 5.6).
### Arquivar, sem apagar
`archived_at` preenchido + `active = false` + execuções `agendado` viram `cancelado` ("Máquina arquivada"). Restaurar = limpar `archived_at` (volta **desligada**). A sessão **não pode apagar** (policy restritiva de `delete`); só manutenção por serviço. Isso evita o `on delete cascade` de `automation_runs` apagar histórico.

## 3. Gatilhos
Mesmo padrão dos atuais (o banco cria as execuções; o motor só processa). Sempre `kind = 'personalizada' and trigger_event = X and active and archived_at is null`, com `managed`/`kind` explícitos.
| Gatilho | Fonte | `event_key` |
|---|---|---|
| agendamento criado | `AFTER INSERT` em `appointments` | id do agendamento |
| compareceu / faltou / cancelou | `AFTER UPDATE OF status` em `appointments` (`old <> new`) | id do agendamento |
| conversa encerrada | `AFTER UPDATE OF status` em `conversations` | id da conversa |
| aniversário | `custom_machines_birthdays()` por `pg_cron` de hora em hora (`contacts.birthday` = hoje no fuso da empresa; só empresas com máquina de aniversário ligada; 29/02 vale 28/02, como na visão `contact_crm`; cadastros mesclados ficam de fora) | `aniversario:AAAA` |
Os passos e canais são criados **na hora do evento**: uma execução por **passo × canal**, todas com o mesmo `due_at`. Editar o texto/template afeta os envios pendentes (o motor lê na hora do envio); editar atraso, gatilho ou canais **não** reescreve execuções já criadas (a tela diz isso).

## 4. Canais e envio simultâneo
### 4.1 Seleção
`automations.channels`. Ligar exige ≥ 1 canal. Cada tipo de máquina declara os canais permitidos em código. A tela mostra o estado real de cada canal (conectado, falta algo) e bloqueia o que não está pronto.
### 4.2 Fan-out
Uma execução por passo e canal; cada uma é reivindicada e processada **de forma independente** (`claim_automation_runs`). Alcançabilidade é verificada **na hora do envio**:
- **WhatsApp**: canal conectado + telefone do contato + (dentro da janela de 24h) — ver 4.4.
- **Telegram**: o cliente já iniciou conversa com o bot (identidade existe).
- **E-mail**: contato tem e-mail, não saiu da lista, template ativo, remetente configurado, teto diário da empresa não atingido.
Inalcançável → `pulado` com motivo ("Cliente sem conta no Telegram"); erro do provedor → `falhou` com motivo. O histórico mostra uma linha por tentativa, com o ícone do canal.
### 4.3 Regras compartilhadas
Descadastro e silêncio global valem para todos os canais. `stop_when: respondeu` considera resposta em **qualquer** canal (pula também os pendentes dos outros canais). Teto diário por contato **e por canal**. Idempotência pelo índice único.
### 4.4 Limites conhecidos
- **WhatsApp**: texto livre só até 24h depois da última mensagem do cliente, e só para quem já tem conversa; fora disso a Meta exige modelo aprovado, que o adaptador **ainda não envia**. v1: a tela avisa (atraso > 24h ou contato sem conversa) e a falha aparece com motivo. Modelos aprovados = etapa própria.
- **Telegram**: só alcança quem já falou com o bot.
- Para enviar a quem ainda não tem conversa naquele canal, o motor cria/reaproveita a conversa (contato × canal); o "aguardando resposta" não conta conversa só com mensagem de saída.
- **Aviso na tela** com mais de um canal: "Quem estiver em todos os canais marcados recebe a mensagem em cada um."

## 5. E-mail e templates
### 5.1 Por que bloco próprio
E-mail exige assunto, HTML, descadastro e domínio verificado; não tem conversa, janela de 24h nem recibo de leitura. Por isso **não usa o campo de texto do chat**.
### 5.2 Onde ficam os templates
**Configurações → E-mail** (área própria; também acessível por link dentro da Máquina). Duas seções: **Remetente** (nome que aparece, e-mail para respostas, estado do envio) e **Templates**. Permissão: a mesma `automacoes` ("Máquinas"). O existente "Modelos de mensagem" do Radar (WhatsApp/Meta: status de aprovação, finalidade) **não é reaproveitado**, para não misturar regras diferentes (e-mail não tem aprovação da Meta).
### 5.3 O que é um template
Assunto + texto (com as mesmas variáveis dos botões "Inserir") + botão opcional (rótulo e endereço) dentro do **layout fixo da Naya**: cabeçalho com logo e cores do Kit da marca, corpo, botão, rodapé com contatos da empresa e link de descadastro. Estilos em linha, fontes seguras de e-mail (as do Kit não carregam em Gmail/Outlook). **Sem editor visual**; um formulário simples com **prévia** ao lado.
**Assunto e conteúdo ficam no template.** A Máquina só escolhe qual template usar (por passo). Para uma mensagem diferente, o usuário **duplica** o template. Isso mantém um só lugar para editar e deixa claro "usado em N máquinas".
### 5.4 Ações
Criar, editar, **duplicar**, **visualizar** (com dados de exemplo e, depois do Resend, "enviar teste para mim"), **ativar/desativar** e arquivar (nunca apagar). Dentro da Máquina: seletor de template + "Ver" + "Criar a partir do texto do chat" (ponto de partida: copia o texto do chat para um template novo).
### 5.5 Template padrão
Cada empresa recebe, na primeira visita, o **"Padrão da Naya"**: pronto, **editável**, com "Restaurar original"; não pode ser arquivado (sempre existe ao menos um ativo). É o escolhido por padrão ao marcar E-mail.
### 5.6 Quando um template é desativado
- Se alguma Máquina **ligada** usa o template, a tela **avisa quais** e pede confirmação.
- Depois de desativado: os envios de e-mail dessa Máquina ficam `pulado` com motivo "Template desativado"; **os outros canais seguem normalmente**; o cartão da Máquina mostra o alerta "E-mail sem template ativo".
- Uma Máquina não pode ser **ligada** com template desativado.
- Arquivar um template em uso segue a mesma regra.
### 5.7 Validação de variáveis
Variável que não existe no gatilho (ex.: `{hora}` num aniversário) é recusada ao escolher o template e, por segurança, o envio é pulado com motivo se ainda assim ocorrer; nunca sai `{variável}` crua para o cliente.
### 5.8 Descadastro e limites
Link no rodapé assinado (mesmo padrão `HMAC + NAYA_SECRET` das artes) → página pública `/sair-email/<token>` (entra em `PUBLIC_PATHS`) que grava `contacts.email_opted_out_at`. Descadastro de e-mail **não** corta WhatsApp/Telegram de lembretes; o "sair" digitado no chat continua valendo para tudo. Teto diário de e-mails por empresa (a chave do Resend é única da Naya).
### 5.9 Estrutura no banco
Tabela nova `email_templates(client_id, name, subject, body, button_label, button_url, active, is_default, archived_at, created_by_name, updated_by_name, created_at, updated_at)`; nome único por empresa entre os não arquivados; RLS na forma barata (`perm_clients('automacoes')`), chave composta de empresa e policy restritiva contra `delete`. O vínculo com a Máquina é por `steps[].email_template_id` (jsonb), validado ao salvar e **relido na hora do envio**; como a sessão não apaga templates, não há referência quebrada.

## 6. Foto de perfil por canal (análise; implementação separada)

> **OBSOLETA (atualizado em 19/10/2026):** a única recomendação viável era o Telegram, que foi encerrado em 08/10/2026 (F49). A etapa P.1 não será feita. A análise abaixo fica só como registro. O que ela diz do WhatsApp (a API oficial não entrega a foto do cliente) é da análise original e não foi reverificado.
| Canal | A API entrega a foto? | Observação |
|---|---|---|
| **Telegram** | **Sim**, com chamadas extras: `getUserProfilePhotos` → `getFile` → baixar | O corpo do webhook **não** traz a foto. A URL do arquivo contém o token do bot, então baixar **no servidor** e guardar; pode vir vazia se a pessoa restringe a foto nas configurações de privacidade. |
| **WhatsApp** | **Não.** | A API oficial (Cloud API) entrega só nome e número (`profile.name`). Não existe endpoint de foto do cliente. As soluções que mostram a foto usam APIs não oficiais, proibidas pelo projeto. |
| Instagram / Messenger (futuro) | Sim, pelas APIs de perfil de usuário (`profile_pic`) | A URL expira: baixar e guardar. Só para quem já escreveu à empresa. |
| E-mail | Opcional (Gravatar) | Expõe o hash do e-mail a terceiro; não recomendado. |
**Hoje**: nada é guardado. Contatos não têm coluna de foto (só os usuários da equipe têm, no cadastro de acesso). As conversas mostram as iniciais (`Avatar`).
**Uma foto diferente por canal é natural**: `contact_identities` já é uma linha por contato × canal (`unique (client_id, channel_kind, external_id)`). Basta acrescentar `avatar_path`, `avatar_checked_at`, `avatar_status` (`ok | vazia | erro`).
**Desenho**: ao chegar mensagem (no `after()` do webhook, sem atrasar a resposta), se a identidade não tem foto ou ela tem mais de 30 dias, buscar a foto do canal, reduzir para ~128 px (JPEG) e guardar em um **bucket privado** `perfis/<empresa>/<identidade>.jpg`. O painel serve pela rota autenticada `/c/<slug>/avatar/<identidade>` com cache de navegador. A conversa mostra a foto do canal **da própria conversa**; sem foto, iniciais.
**Desempenho**: custo só no webhook e no máximo 1× a cada 30 dias por pessoa (2 chamadas + 1 download pequeno, ~0,3–0,8 s, em segundo plano); a lista de conversas não faz chamada externa; ~5–10 KB por foto (1.000 contatos ≈ 10 MB).
**Privacidade (LGPD)**: foto é dado pessoal. Guardar só o necessário (miniatura), bucket privado, nunca em página pública, apagar junto com o contato (já existe "apagar o cliente") e mencionar no aviso de privacidade; respeitar quando o canal não entrega a foto.
**Recomendação**: viável **só para Telegram agora** (e Instagram/Messenger quando existirem adaptadores); **WhatsApp não é possível pela API oficial**. Banco: 1 migration pequena. Fazer como etapa independente, depois da Fase C.1. O cliente que está no WhatsApp continuará com as iniciais, e a equipe poderá, no futuro, definir uma foto manual.

## 7. Telas
- **Quadro**: botão **Nova máquina**; cartões das personalizadas na camada escolhida (selo "criada por você") com os ícones dos canais marcados; filtro **Arquivadas**.
- **Criar/editar (uma página)**: nome, camada, gatilho; **Canais de envio** (3 caixas com o ícone do canal e o estado real); passos (atraso + texto do chat + botões de inserir + prévia); se E-mail marcado, por passo o **seletor de template**; "parar quando"; aviso de mais de um canal e de atraso > 24h no WhatsApp. Nasce **desligada**.
- **Ações**: ligar/desligar, **arquivar** (confirmação clara), restaurar (C.4).
- **Histórico**: uma linha por tentativa, com canal e motivo.
- **Configurações → E-mail**: remetente + templates (lista com "usado em N máquinas").
- Modelos prontos de máquina (um clique cria a mesma linha): Aniversário, Cuidado pós-atendimento, Recuperação de falta, Cancelou: oferecer remarcar.

## 8. Segurança, RLS e permissões
Permissão única `automacoes`. Policies restritivas: sessão não cria tipo de sistema nem `managed`; `kind` imutável; sessão sem `delete` em `automations` e `email_templates`. Limites: 20 máquinas ativas por empresa, 3 passos, texto de chat ≤ 1.000 caracteres, assunto ≤ 150, corpo de e-mail ≤ 5.000. Teto global por contato por dia (3 mensagens por canal). Toda coluna/tabela nova entra no teste de isolamento e no snapshot da RLS.

## 9. Riscos e mitigação
| Risco | Mitigação |
|---|---|
| Mensagem duplicada ao mesmo cliente em vários canais | decisão do usuário, avisada na tela; teto diário por canal |
| Spam por várias Máquinas | cooldown, teto por contato, silêncio, máx. 20 ativas |
| Mensagem fora de contexto | reconferência por gatilho e `stop_when`, sempre na hora do envio |
| Template desativado/variável inexistente | seção 5.6/5.7: pula com motivo, nunca envia texto cru |
| Reputação do domínio / cota do Resend compartilhada | teto diário por empresa; domínio verificado; descadastro |
| WhatsApp fora da janela | aviso na criação + motivo exato; modelos aprovados depois |
| Perder histórico | sem delete pela sessão; arquivar cancela só o futuro |
| Quebrar máquinas de sistema | nenhuma migração delas; os 5 processadores não mudam; testes atuais devem passar sem edição |

## 10. Testes
Integração: cada gatilho × canal cria as execuções certas só para `personalizada` ativa e não arquivada; idempotência; falha de um canal não afeta o outro; `pulado` × `falhou`; arquivar cancela o futuro e preserva histórico; sessão não apaga; `kind` imutável; limites; template desativado; isolamento entre empresas; permissões (Gerente sim, Recepção não); snapshot da RLS. Unitários: regras puras (passos, atrasos, variáveis × gatilho, teto, cooldown, assinatura do descadastro). Regressão: lembrete, confirmação, encerramento, NPS e falta passam sem edição.

## 11. Etapas (cada uma para na aprovação)
| Etapa | Entrega | Migration |
|---|---|---|
| **C.1** | colunas e constraints; `kind` imutável; sem delete; gatilhos de agendamento/conversa; `deliverToContact`; `processCustom` (1 passo) com **WhatsApp e Telegram**; criar/editar/arquivar; histórico por canal | sim; **FEITA (em produção; migrations 20261125 a 20261128)** |
| **C.2** | **E-mail**: Resend em produção (pré-requisito 0), `email_templates`, Configurações → E-mail, template padrão, bloco de e-mail na Máquina, descadastro | sim; **FEITA como E-mail Marketing** (ver `FASE_C2_EMAIL_MARKETING.md`), e não como bloco dentro das Máquinas de chat |
| **C.3** | até 3 passos, `stop_when`, cooldown, tetos; aniversário (cron diário) | pequena; **FEITA (F40)**: `stop_when` e `cooldown_days` na migration 20261208000001 e o aniversário na 20261209000001; `anchor` e tetos adicionais não foram feitos |
| **C.4** | modelos prontos de máquina, restaurar arquivadas | **feita (F40)**: restaurar já existia (`restoreMachine`, volta desligada, filtro "arquivadas"); modelos por evento em `MACHINE_MODELS` (Aniversário, Cuidado pós-atendimento, Recuperação de falta, Cancelou: oferecer remarcar), no quadro em "Começar de um modelo" junto com os 3 do E-mail Marketing; abre o formulário preenchido (a pessoa confere, escolhe os canais e salva; nasce desligada), em vez de criar direto. A coluna `source` não foi criada. |
| **P.1** (independente) | foto de perfil do Telegram nas conversas | sim; **CANCELADA** (o Telegram foi encerrado em 08/10/2026, F49) |
| **D** | gatilhos de integração (Naya Connect): `trigger_event` com prefixo `integracao.`, `source = 'integracao'` | depende |

## 12. O que preciso de você para começar (histórico: desenho aprovado em 2026-10-03 e já implementado, ver o Status no topo)
1. Aprovar este desenho (principalmente 5.3 "assunto e conteúdo no template", 5.6 "template desativado" e 5.8 "descadastro só de e-mail").
2. Confirmar a **ordem**: C.1 primeiro (chat) e e-mail depois em C.2, já que o Resend ainda não está pronto — ou esperar o e-mail para entregar tudo junto.
3. Limites iniciais: 20 máquinas ativas por empresa, 3 passos e 3 mensagens por contato por canal por dia.
4. Quem cria: a permissão atual (Gerente e dono) basta?

## 13. C.1 — como ficou (implementação)
Migration `20261125000001_maquinas_personalizadas.sql`. Diferenças em relação ao desenho acima:
- **Passos**: a C.1 já aceita até 3 passos (limite aprovado), cada um com atraso em minutos/horas/dias depois do gatilho. `stop_when` e `cooldown_days` foram feitos na C.3 (F40, parte 1: o cooldown conta a criação da execução, no spawn; `agendamento_mudou` só vale em gatilho sem agendamento, nos demais já vale `triggerStillHolds`); `anchor` e aniversário ficam para a C.3.
- **Gatilhos**: agendamento criado, compareceu, faltou, cancelou, conversa encerrada.
- **Alcance**: o motor **não cria conversa**. Sem conta no canal → `pulado` ("Cliente sem conta no Telegram"); com conta mas sem conversa naquele canal → `pulado`. WhatsApp fora da janela de 24h → `falhou` com o motivo.
- **Limites no banco**: 20 máquinas **ligadas** por empresa (desligadas e arquivadas não contam), 1–3 passos, texto ≤ 1.000, atraso 0–30 dias. Teto de 3 mensagens por contato, por canal, por dia: conferido no motor (conta só envios de máquinas personalizadas).
- **Índices**: os dois índices únicos das máquinas de sistema passaram a valer só para `event_key is null`, e os 7 gatilhos de sistema tiveram só o `on conflict ... where` reescrito (corpo idêntico). Os testes de sistema passam sem edição.
- Arquivar cancela só `agendado`; restaurar volta desligada; a sessão não apaga máquina (policy restritiva).
