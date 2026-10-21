# Auditoria funcional da Naya.ia

> **Data:** 21/10/2026. **Natureza:** inventário somente leitura, feito para planejar módulos comerciais habilitáveis por empresa (tenant).
> **Base analisada:** worktree `~/naya-indice`, commit `82f749f` (é a `origin/main` em `0445f15`, a PR #154, mais um commit só de documentação). Código em `src/`, 101 migrations em `supabase/migrations/`, testes em `tests/`, `docs/FALTA.md` e demais documentos.
> **O que NÃO foi feito:** nenhum teste foi executado, nenhum banco (local ou produção) foi consultado, nenhuma rede foi acessada. Tudo que depende de execução ou de dado de produção está marcado como **hipótese**. O estado aplicado das migrations em produção não foi verificado.
> **Convenções:** **[C]** = comprovado por leitura de código/SQL/teste (com caminho). **[H]** = hipótese ou ponto a confirmar. Estados: **Implementado**, **Parcial**, **Planejado**, **Descontinuado**.
> **Como ler:** as seções 1 a 9 são a síntese. Os **Anexos A a D** trazem o levantamento detalhado, função a função, que sustenta cada conclusão (anexo A: Atendimento/IA/canais; B: Agenda/NPS/questionários; C: CRM/campanhas/automações; D: tenant/RLS/jobs/planos). Nas seções de síntese, "Anexo X §n" aponta para a evidência.
> **Atualização de 21/10/2026 (depois da auditoria):** os achados R-01 e R-04 foram corrigidos na PR #156 (merge `6b6a6ec`, em produção; o R-04 foi confirmado por teste que falha sem a correção e, em produção, `/p/<token>` anônimo passou a abrir). A fundação de módulos por empresa foi entregue na PR #157 (merge `a7f9107`, em produção só como código): a migration `20261214000004_modulos_por_empresa.sql` **não foi aplicada em produção** e nada no app a usa ainda. O restante do documento descreve o estado no momento da auditoria (`82f749f`) e não foi reescrito.
> **Linha de base do código:** o `CLAUDE.md` do repositório está desatualizado quanto à próxima migration (ver seção 9.3); este documento usa o que está nos arquivos.

---

## 1. Visão geral do produto

**Propósito.** A Naya.ia é um atendente de IA omnicanal para negócios de serviço (academias, estúdios, clínicas, estéticas, salões, pousadas). Ela recebe mensagens do cliente final pelos canais, responde com base no "Cérebro" (conhecimento da empresa), agenda, confirma, lembra, pesquisa satisfação, faz follow-up e presta contas ao dono por e-mail. Referência: `CLAUDE.md` (seção Produto) e `PLANO_NAYA.md`.

**Públicos atendidos.**
| Público | Como usa | Superfície |
|---|---|---|
| Cliente final (contato) | Conversa por WhatsApp/Instagram, agenda, responde NPS/pesquisas/questionários, indica amigos | Canais, `/agendar/[slug]`, `/pesquisa/[token]`, `/p/[token]`, `/q/[token]`, `/indicacao/[code]`, `/minhas-indicacoes/[token]` |
| Equipe da empresa (dono, gerente, atendente, recepção, profissional, marketing) | Atende, agenda, trata contatos, campanhas, relatórios | `/c/[slug]/...` (17 permissões por área) |
| Equipe Naya (staff) | Cria empresas, vê visão geral e custo da plataforma, entra em qualquer empresa | `/painel`, tabela `naya_staff` |
| Sistemas externos | Meta, Evolution (gateway QR), Resend, IA (OpenAI/Anthropic/Google), Azure | Webhooks, crons, MCP |

**Principais fluxos operacionais** (todos [C], ver anexos):
1. **Mensagem recebida → resposta.** Webhook do canal (`src/app/api/webhooks/*`) → `handleInbound` em `src/lib/core.ts` → resolve contato (`contact-resolve.ts`) → cadastro de lead → fluxo de agendamento por regras (`booking-chat.ts`) → decisão de resposta (`reply.ts`: Cérebro → dados → menu → IA → equipe) → envio pelo adaptador (`deliverToChannel`). Se falha antes de gravar, a mensagem vai para `inbound_failures` e é reprocessada.
2. **Agendar.** Pela conversa (regras, sem IA), pela página pública `/agendar/[slug]`, pela Agenda interna, ou por proposta da IA do painel/MCP aprovada por um humano (`pending_actions`).
3. **Do agendamento ao pós-atendimento.** Triggers em `appointments` criam tarefas em `automation_runs` (lembrete 1h, confirmação 24h, detecção de falta, NPS, indicações, Máquinas) que o worker `automations-worker` (pg_cron a cada 5 min) executa.
4. **Relacionamento.** Radar (listas por regra, funil, fila de mensagens), Máquinas personalizadas, Campanhas, E-mail marketing, Indicações.
5. **Prestação de contas.** Resumo diário por e-mail, Dashboard (métricas calculadas só em funções SQL), Relatórios e Atas.
6. **Plataforma.** Painel Naya (visão de todas as empresas, custo da plataforma), Assinatura (informativa).

**Estado geral do produto.** Em fase de piloto: "Sem cobrança durante o piloto" (`src/app/c/[slug]/assinatura/page.tsx`). Os canais oficiais da Meta nunca foram validados com número real; o WhatsApp por QR (gateway) foi validado em ensaio com chip real (06 a 12/10/2026, `docs/FALTA.md` F44/F12/F50). A IA generativa teve uso real único no ensaio.

---

## 2. Inventário de módulos e funcionalidades

### 2.0 Mapa dos módulos

Foram identificadas **25 áreas funcionais**: **20 de produto** (candidatas a módulo comercial) e **5 de plataforma** (núcleo, não comercializáveis separadamente). Os IDs `M01..M25` são usados no restante do documento.

| ID | Módulo | Tipo | Resumo do estado |
|---|---|---|---|
| M01 | Atendimento / Inbox | Produto | Implementado; lacuna de permissão em `replyAsStaff` (R-01) |
| M02 | Canais (WhatsApp oficial, WhatsApp por QR, Instagram) | Produto | Parcial: nenhum validado com número/conta real da Meta; QR validado em ensaio |
| M03 | IA de atendimento (modos, orçamento, voz, tradução) | Produto | Implementado; uso real único no ensaio |
| M04 | Cérebro (base de conhecimento) | Produto | Implementado; documentos congelados |
| M05 | Assistente "Peça para a Naya" e Conectores (MCP) | Produto | Assistente implementado; MCP parcial (piloto só para empresa demo) |
| M06 | Chat da equipe | Produto | Implementado |
| M07 | Agenda (interna, horários, feriados, aprovação) | Produto | Implementado |
| M08 | Catálogo (serviços e profissionais) | Produto/núcleo | Implementado |
| M09 | Agendamento online (página pública e pela conversa) | Produto | Implementado; riscos de abuso (R-12) |
| M10 | Máquinas de automação (sistema e personalizadas) | Produto | Implementado com lacunas (gateway; janela de 24h) |
| M11 | NPS / Satisfação | Produto | Implementado |
| M12 | Pesquisas personalizadas | Produto | Implementado (ressalva R-04 sobre `/p/`) |
| M13 | Questionários | Produto | Implementado |
| M14 | Indicações | Produto | Implementado |
| M15 | CRM / Radar | Produto | Implementado; fila `mensagem_ia` sem nova tentativa |
| M16 | Contatos (núcleo de dados) | Núcleo | Implementado |
| M17 | Relatórios e Atas | Produto | Implementado |
| M18 | Campanhas (WhatsApp em massa) | Produto | Parcial |
| M19 | Criador de artes, legendas e kit da marca | Produto | Implementado |
| M20 | E-mail marketing e e-mail individual | Produto | Implementado |
| M21 | Equipe, usuários, convites e permissões | Plataforma | Implementado |
| M22 | Configurações da empresa | Plataforma | Implementado |
| M23 | Dashboard, métricas, avisos, resumo diário, primeiros passos | Plataforma | Implementado |
| M24 | Painel Naya e Assinatura | Plataforma | Painel implementado; Assinatura só informativa |
| M25 | Infraestrutura: worker/cron, saúde, backup, exportação auditada | Plataforma | Implementado |

Não existem, e portanto ficam fora do inventário: canal de **e-mail de entrada** (só há o webhook do Resend para bounce/spam), **Messenger** (citado como "depois" em `CLAUDE.md`), integração com **Google Agenda** (descartada), **vendas/faturamento** (decisão de produto: fora do sistema, apesar de a tabela `sales` e colunas de receita seguirem no banco).

### 2.1 M01 Atendimento / Inbox
- **Finalidade:** a equipe vê, assume, responde, etiqueta, encerra e anota conversas; a IA responde enquanto a conversa está em modo `ia`.
- **Funcionalidades:** lista e thread com filtros (`conversas/page.tsx`); assumir/devolver à IA/encerrar com motivo/notas (`assumeConversation`, `returnToAi`, `closeConversation`, `addNote` em `src/app/c/[slug]/actions.ts`); compositor com imagem rápida, áudio e tradução (`replyAsStaff`, `sendStaffAudio`, `components/conversation-composer.tsx`); etiquetas (`setConversationTags` → RPC `set_contact_tags`); marcar não lida e som de alerta (`conversation-unread.ts`, rota `novas-mensagens`); fila "Não recebidas" (`conversas/nao-recebidas`, `inbound_failures`); respostas rápidas e motivos de encerramento.
- **Tabelas/SQL:** `conversations`, `messages`, `conversation_notes`, `close_reasons`, `quick_replies`, `inbound_failures`; funções `conversation_previews`, `set_contact_tags`; triggers `messages_encerramento`, `conversations_encerramento`, `conversations_nps` (migrations `20261104000001`, `20261105000001`, `20261206000001`, `20261212000001/2`).
- **Estado:** Implementado. **Limitações [C]:** `replyAsStaff` não verifica `conversas` e envia via cliente admin (R-01, Anexo A §2.2); `/conversas` não usa `NoAccess`; mídia de entrada só é guardada para áudio; limite de 6 mensagens/min descarta em silêncio (`core.ts:202-203`). Sem teste de permissão das actions.
- **Detalhe:** Anexo A §2.1 a §2.5.

### 2.2 M02 Canais
- **WhatsApp oficial (Cloud API):** `lib/channels/whatsapp.ts`, `api/webhooks/whatsapp/route.ts` (HMAC `x-hub-signature-256` sobre o corpo bruto). **Parcial:** nunca validado com número real (F14); não envia modelos aprovados (F05), então fora da janela de 24h o envio falha e vira `fora_da_janela`.
- **WhatsApp por QR (gateway Evolution):** `lib/channels/whatsapp-gateway.ts`, `lib/gateway/*`, `api/webhooks/gateway`, `api/gateway/[channelId]/{qr,status}`, `infra/gateway/`. **Parcial:** validado no ensaio; `settings.ai_reply` não tem tela (R-07); sem aceite registrado do cliente (R-08); resposta pelo celular não passa a conversa para humano (R-09); hospedagem para clientes externos pendente (D08).
- **Instagram Direct:** `lib/channels/instagram*.ts`, `api/instagram/{connect,callback}`, `api/webhooks/instagram`. **Parcial:** nunca validado com a Meta (F41); sem áudio de saída.
- **Telegram:** **Descontinuado** em 08/10/2026 (`20261205000007_telegram_encerrado.sql`; histórico só leitura). Ainda há resíduos de texto em `radar/page.tsx:20` e `automacoes-board.ts`.
- **Núcleo independente de canal:** `ADAPTERS` em `lib/channels/registry.ts` tem só `whatsapp`, `whatsapp_gateway`, `instagram`. Tabelas: `channels`, `secrets`, `gateway_instances`. Detalhe: Anexo A §2.7 a §2.11.

### 2.3 M03 IA de atendimento
- **Funcionalidades:** interface única de IA com plano B e registro em `ai_usage` (`lib/ai.ts`, `ai-prompt.ts`); modos "Somente Cérebro / Cérebro e IA / IA em todas" (`ai-mode-rules.ts`); teto diário por empresa (`ai-budget.ts`, `ai_spend_today`, `set_ai_budget`); transcrição e resposta em áudio (Azure, `speech.ts`); tradução (`translate.ts`); chave de IA da própria empresa (`secrets`).
- **Estado:** Implementado; **não validado** com IA real além do ensaio de 06/10 (`docs/FALTA.md` F13 desatualizado). **Parcial:** homologação de modelos F29 é só biblioteca (`HOMOLOGATED_MODELS = []`). **Planejado (tela sem backend):** "avisos urgentes por e-mail" (`notification_targets.urgent` sem emissor).
- **Limitações [C]:** resposta livre da IA não passa por filtro de preço/desconto (A7); cotas Azure de voz/tradução são globais da plataforma, com `limit(100000)` (A9). Anexo A §2.12, §2.13, §2.16.

### 2.4 M04 Cérebro
- **Funcionalidades:** respostas por tema, FAQ, catálogo/equipe, "Ensine a Naya" (sugestões e perguntas sem resposta), entrevista, questionário, Prova do Cérebro, busca híbrida com vetores, memória por contato apagável. Páginas em `c/[slug]/cerebro/*`; libs `brain*.ts`.
- **Tabelas:** `brain_items`, `brain_documents`, `brain_chunks` (pgvector 1536), `brain_history`, `brain_pending`, `brain_exams`, `contact_memory`; `brain_search`, `brain_split`.
- **Estado:** Implementado, exceto **documentos congelados** (`DOCUMENTS_READ_ONLY = true`, `cerebro/actions.ts:53`). Leitura aberta a qualquer membro (`cerebro/layout.tsx` não bloqueia); edição exige `cerebro`. Embeddings usam chave e cota da plataforma. Anexo A §2.15.

### 2.5 M05 Assistente e Conectores (MCP)
- **Assistente "Peça para a Naya":** `components/command-bar.tsx`, `lib/assistant*.ts`, `assistant-actions.ts`. Comandos por regex; IA opcional (`ai_settings.assistant_ai`) com ferramentas; escrita só como ação pendente confirmada por clique. **Implementado.** Ferramentas do modo painel não são filtradas por permissão (só o MCP filtra), e a leitura depende de RLS larga (hipótese H-04).
- **MCP:** `api/mcp/[token]/route.ts`, `lib/mcp-auth.ts`, `conectores/*`, tabelas `mcp_tokens`, `pending_actions`. **Parcial:** piloto restrito a empresas `clients.demo = true` (F23-B); URL secreta sem expiração nem limite de taxa; roda com cliente admin, sem RLS como segunda barreira. Anexo A §2.17, §2.18, §2.21.

### 2.6 M06 Chat da equipe
`c/[slug]/equipe/*`, `components/team-chat*.tsx`; tabelas `team_rooms`, `team_messages`, `team_reads`, `departments` (`20261005000001`, `20261006000001`, `20261030000001`). **Implementado**; testado só em nível de RLS; sem teste das actions. Observação: `/equipe` é o chat, **não** a gestão de usuários (esta fica em `configuracoes/usuarios`). Anexo A §2.19, Anexo C §8.

### 2.7 M07 Agenda
- **Funcionalidades:** visões dia/semana/grade/mês/profissionais; criar, remarcar, desmarcar, registrar presença/falta (`createAppointment`, `changeAppointment`, RPC `change_appointment`); aprovação de agendamentos online (`status = 'pendente'`, `client_settings.booking_needs_approval`); fila de pedidos da IA (`pending_actions`); horários por dia da semana, feriados nacionais e datas especiais (`schedule-rules.ts`, `business_hours`, `business_exceptions`); "Agenda pronta?" (`agenda-readiness.ts`).
- **Tabelas/SQL:** `appointments` (exclusão por `gist` por profissional), `appointment_history`, `booking_holds`, `business_hours`, `business_exceptions`; 7 triggers em `appointments` (`appointments_track`, `_lembrete`, `_confirmacao`, `_falta_deteccao`, `_nps`, `_referrals`, `_custom_machines`).
- **Estado:** Implementado. **Limitações [C]:** fuso `-03:00` fixo na agenda; `pendente` nunca expira; comparecimento é manual; agendamento sem profissional não é travado contra sobreposição. **Planejado:** sinal Pix (`deposit_*` sem uso). **Descontinuado:** Google Agenda (`professionals.calendar_id`, `appointments.google_event_id` sem uso). Anexo B §1.1, §1.3.

### 2.8 M08 Catálogo (serviços e profissionais)
`configuracoes/cadastros`, `saveOffering`/`saveProfessional`; tabelas `offerings`, `professionals`, `professional_offerings`. **Implementado**, mas é **núcleo compartilhado**: alimenta Cérebro, respostas de preço, Criador de artes, indicações, relatórios, NPS por profissional e onboarding. Descompasso: a action exige `configuracoes`, a RLS exige `catalogo`. Anexo B §1.2.

### 2.9 M09 Agendamento online
- **Página pública** `/agendar/[slug]` (+ `/confirmado/[id]`): `holdSlot`, `bookOnline`, `lib/booking.ts`; desligada por padrão (`booking_enabled = false`).
- **Pela conversa:** `booking-chat.ts`, `reschedule-chat.ts` (regras e estado em `messages.payload`, sem LLM); só entram se `booking_enabled`.
- **Estado:** Implementado. **Riscos [H]:** sem verificação de telefone nem limite por IP; agendamento online não cria conversa, então confirmação/lembrete podem falhar com "Contato sem conversa em nenhum canal" [C]. Sem teste direto de `bookOnline`/`holdSlot`/`bookingChat`. Anexo B §1.4, §1.5.

### 2.10 M10 Máquinas de automação
- **De sistema:** confirmação 24h, lembrete 1h, encerramento automático, follow-up de contatos sem agendamento, NPS automático, detecção de falta (sempre ativa, invisível). **Personalizadas:** por gatilho/evento, passos e canal por passo, aniversário, e-mail por passo. Motor `lib/automations.ts`, regras `maquinas-rules.ts`; tabelas `automations`, `automation_runs`.
- **Jobs:** `automations-worker` (pg_cron `*/5`), `maquinas-aniversarios` (pg_cron `5 * * * *`).
- **Estado:** Implementado e bem testado. **Lacunas [C]:** máquinas personalizadas só funcionam com `kind = 'whatsapp'` (R-06); lembrete e confirmação no WhatsApp oficial fora da janela de 24h não saem (F05); a mensagem "te aviso quando a equipe confirmar" não tem aviso implementado (R-05). **Planejado:** Fase D (gatilhos `integracao.*`/Naya Connect) sem código. Anexo C §7, Anexo B §1.7 a §1.10.

### 2.11 M11 NPS / Satisfação
`c/[slug]/nps/*`, página pública `/pesquisa/[token]`; `nps_responses`, `nps_invites`, `nps_answers`, `nps_touchpoints`; gatilhos `conversations_nps` e `appointments_nps`; função `nps_report`; trigger `invite_window_guard` (1 convite a cada 30 dias por contato). **Implementado.** Acoplado a Agenda (último agendamento `compareceu`, bloqueio se há agendamento aberto) e a Atendimento (disparo ao encerrar conversa). Anexo B §1.12.

### 2.12 M12 Pesquisas personalizadas
`nps/pesquisas/*` (editor, compartilhar, resultados, poster PDF/imagem, exportação CSV), página pública `/p/[token]`; `surveys`, `survey_questions`, `survey_invites`, `survey_responses`, `survey_answers`; `automations.survey_id`. **Implementado.** **Ressalva R-04 [C]:** `/p/` não está em `PUBLIC_PATHS` de `src/proxy.ts:5` e o `matcher` não a exclui; pelo código, visitante sem sessão é redirecionado a `/login`. Efeito em produção não verificado. Usa a permissão `nps`. Anexo B §1.13.

### 2.13 M13 Questionários
`c/[slug]/questionarios/*`, página pública `/q/[token]`; 6 tabelas `questionnaire*` (`20261202000001`); aceite separado com IP/UA/hash; permissões `questionarios` e `questionarios_respostas` (dados de saúde); nada vai para Cérebro/IA. **Implementado.** Independe da Agenda. **Planejado:** cobrança automática por Máquinas. Anexo B §1.14.

### 2.14 M14 Indicações
`campanhas/indicacoes/*`, `/indicacao/[code]`, `/minhas-indicacoes/[token]`; `referral_programs`, `referrers`, `referrals`, `referral_rewards`; trigger `appointments_referrals`. **Implementado**, **dependente da Agenda** para progredir (`lead → agendou → compareceu`) e liberar prêmio. Usa a permissão `campanhas`. Anexo B §1.15.

### 2.15 M15 CRM / Radar
`c/[slug]/radar` (listas inteligentes por regra `SMART_LISTS`, funil manual/automático, fila de mensagens, modelos, filtros salvos), `components/pipeline-board.tsx`; tabelas `crm_tasks`, `crm_filters`, `message_templates`, visão `contact_crm`, função `contact_journey`. **Implementado**; as "Recomendações do Cérebro da IA" são regras fixas, não IA. **Lacuna [C]:** o worker `mensagem-ia` não tem nova tentativa, marca de envio incerto nem batimento. Job: `mensagem-ia-worker` (pg_cron `*/5`). Anexo C §2.

### 2.16 M16 Contatos
Lista, ficha, busca/filtros (`contatos/*`), identidade única (`contact-resolve.ts`), mesclar (RPC `merge_contacts`), importar CSV (até 500 linhas), exportar (auditado em `export_log`), excluir com LGPD (RPC `delete_contact`), etiquetas e gestão (`tags`, RPCs `tag_*`), foto de perfil (**Parcial**: só gateway/Instagram, só em Conversas), cadastro de lead pela conversa (`lead.ts`). **Implementado.** `contacts` é o núcleo compartilhado por quase todos os módulos. **Achado R-02 [C]:** páginas de Contatos não têm `NoAccess`; a RLS de leitura é por empresa (`can_access`), não por módulo. Anexo C §3, Anexo B §1.16.

### 2.17 M17 Relatórios e Atas
`relatorios/*` (gerador por seções, apresentação, PPTX no navegador, PDF por impressão), `relatorios/atas/*` (ata com IA opcional, DOCX); `reports`, `meeting_minutes`; funções `report_*`. **Implementado**; layout bloqueia sem `relatorios`; sem teste do fluxo `generateReport`. Anexo C §4.

### 2.18 M18 Campanhas (WhatsApp em massa)
`campanhas/criador/*`, `lib/campaigns.ts`, `campaign-audience.ts`; `campaigns` + `crm_tasks.campaign_id`; envio pelo worker `mensagem-ia`. **Parcial:** status nunca vira "concluída"; público cortado em 2000; sem modelo aprovado (F05); `dispatchCampaign` não é atômico; no gateway não há guarda contra envio em massa (hipótese). Anexo C §5.1.

### 2.19 M19 Criador de artes, legendas e kit da marca
`campanhas/artes/*`, `campanhas/legendas`, `configuracoes/marca`; `content_arts`, `content_copies`, `art_templates`, `brand_kits`; rota pública `/arte/[id]` (HMAC); job `limpeza-fotos-artes` (pg_cron `30 6 * * *`). **Implementado.** `generateAiCopy` não chama `has_perm`; foto da arte aceita qualquer URL `http(s)` que o servidor busca (R-10, hipótese de exploração). Konva/Canva OAuth do `docs/ROADMAP_CRIADOR_DE_ARTES.md` **não existem**. Anexo C §5.2.

### 2.20 M20 E-mail marketing e e-mail individual
`campanhas/email-marketing/*`, `maquinas/email-marketing/*`, `lib/email-marketing.ts`, `email-individual.ts`, `email-quota.ts`; `email_templates`, `email_marketing_executions`, `client_email_settings`, `email_individual_sends`, `email_quota_usage` (global). Rotas públicas `/sair-email/[contactId]`, `/api/email/descadastro`, `/api/email/resend-webhook`. **Implementado**, desligado enquanto faltarem variáveis do Resend (`emailServiceProblem`). Roda dentro do `automations-worker`. Cota de e-mail é **global da plataforma**. Anexo C §6.

### 2.21 M21 Equipe, usuários, convites e permissões
`configuracoes/usuarios/*` (perfis, usuários, convite por e-mail e por link, setores), `convite/[token]`, `src/lib/profiles.ts` (17 permissões); tabelas `roles`, `members`, `invites`, `naya_staff`. **Implementado.** **Achados:** `equipe` ≈ dono por API direta (R-03); convite por link não é atômico e confirma e-mail sem verificação. Seção 6.

### 2.22 M22 Configurações da empresa
`configuracoes/{atendimento,cadastros,canais,conversas,ia,marca,resumo,usuarios}`; tabelas `clients`, `client_settings`, `ai_settings`, `client_email_settings`, `notification_targets`. **Implementado.** Contém flags técnicas (`booking_enabled`, `weather_enabled` etc.) que **não** são módulos comerciais (seção 6).

### 2.23 M23 Dashboard, métricas, avisos, resumo diário, primeiros passos
`c/[slug]/page.tsx` (todas as métricas via RPC; nenhuma tela calcula), `primeiros-passos` (11 passos), sino de avisos (`alerts()`), resumo diário por e-mail (`/api/cron/resumo-diario`, pg_cron de hora em hora; pula empresas `demo`). **Implementado.** Dashboard e Primeiros passos não têm gate de permissão [C]. Anexo C §9, §10; Anexo B §1.11.

### 2.24 M24 Painel Naya e Assinatura
`/painel` (`staff_overview`, só `is_staff()`; custo da plataforma; criação de empresa com `plan` e `segment`). `c/[slug]/assinatura` é informativa. **Implementado** (painel); **Parcial** (assinatura: sem cobrança, sem troca de plano, `clients.plan` é só rótulo). Anexo D §0, §4.

### 2.25 M25 Infraestrutura transversal
pg_cron + pg_net → `/api/cron/*` (6 jobs, Anexo D §5); `/api/health/*`; backup diário (GitHub Actions `backup.yml`) e heartbeats (`worker_heartbeats`); gateway Evolution em Docker local (`infra/gateway/`); exportação auditada (`export_log`, `lib/export-access.ts`); trava de ambiente (`env-guard.ts`). **Implementado.**

---

## 3. Matriz de funcionalidades

Estado em uma palavra no início da última coluna (Implementado, Parcial, Planejado, Descontinuado); a nota depois do travessão é a ressalva principal. "BG" = processamento em background.

| Módulo | Funcionalidade | Onde aparece | Rotas / API | Tabelas principais | BG | Estado |
|---|---|---|---|---|---|---|
| M01 | Lista e thread de conversas, assumir, devolver à IA, encerrar, notas | `/c/[slug]/conversas` | actions em `c/[slug]/actions.ts` | `conversations`, `messages`, `conversation_notes`, `close_reasons` | triggers de encerramento e NPS | Implementado |
| M01 | Responder pela equipe (texto, imagem, áudio, tradução) | Compositor em Conversas | `replyAsStaff`, `sendStaffAudio` | `messages`, `quick_replies`, bucket `conversas` | — | Implementado — sem checagem de `conversas` (R-01) |
| M01 | Etiquetas na conversa | Conversas, Contatos | `setConversationTags` → RPC `set_contact_tags` | `contacts.tags`, `tags` | — | Implementado |
| M01 | Não lida e som de alerta | Conversas, cabeçalho | `GET /c/[slug]/novas-mensagens` | `conversations.unread_at` | polling de 15 s no navegador | Implementado |
| M01 | Mensagens não recebidas (F10) | `/conversas/nao-recebidas`, sino | `markHandled` | `inbound_failures` | `retryParkedInbound` no worker | Implementado |
| M01 | Respostas rápidas, motivos de encerramento, setores, menu de WhatsApp do cliente | Configurações | `configuracoes/actions.ts` | `quick_replies`, `close_reasons`, `departments`, `menu_items` | — | Implementado |
| M02 | WhatsApp oficial (Cloud API) | Configurações > Canais | `POST /api/webhooks/whatsapp` | `channels`, `secrets` | `after()` | Parcial — nunca validado com Meta real; sem modelos aprovados |
| M02 | WhatsApp por QR (gateway Evolution) | Configurações > Canais | `POST /api/webhooks/gateway`, `GET /api/gateway/[id]/{qr,status}` | `channels`, `gateway_instances`, `secrets` | `checkGatewayConnections` | Parcial — validado só no ensaio; `ai_reply` sem tela; sem aceite |
| M02 | Instagram Direct | Configurações > Canais | `/api/instagram/{connect,callback}`, `POST /api/webhooks/instagram` | `channels`, `secrets` | renovação de token | Parcial — nunca validado com a Meta |
| M02 | Telegram | — | — | histórico em `messages` | — | Descontinuado |
| M02 | Messenger | — | — | — | — | Planejado — sem código |
| M03 | Resposta automática da IA com plano B e modos | Configurações > IA | `handleInbound` (`lib/core.ts`) | `ai_settings`, `ai_usage` | `after()` nos webhooks | Implementado — uso real único no ensaio |
| M03 | Teto diário de gasto por empresa | Configurações > IA | `ai_spend_today`, `set_ai_budget` | `clients.daily_ai_budget_cents`, `ai_usage` | — | Implementado |
| M03 | Transcrição e resposta em áudio | Conversas | `lib/speech.ts` | `speech_usage` | — | Implementado — cota global |
| M03 | Tradução de conversa | Conversas | `translateConversation`, `lib/translate.ts` | `translation_usage` | — | Implementado — cota global |
| M03 | Homologação de modelos (F29) | — | — | — | — | Parcial — só biblioteca e testes |
| M03 | Avisos urgentes por e-mail | Configurações > Resumo | — | `notification_targets.urgent` | — | Planejado — tela sem emissor |
| M04 | Respostas por tema, FAQ, catálogo | `/cerebro` | `cerebro/actions.ts` | `brain_items`, `brain_history` | — | Implementado |
| M04 | Busca híbrida com vetores | (usada pela IA) | `lib/brain-search.ts`, `brain_search` | `brain_chunks` | `after(embedPendingChunks)` | Implementado — chave e cota da plataforma |
| M04 | Documentos e importar site | `/cerebro/documentos` | `registerBrainDocument`, `importSite` | `brain_documents`, bucket `cerebro` | — | Parcial — congelado (`DOCUMENTS_READ_ONLY`) |
| M04 | Ensine a Naya, perguntas sem resposta | `/cerebro/aprendizado`, `/perguntas` | `answerPending`, `dismissPending` | `brain_pending` | — | Implementado |
| M04 | Entrevista, questionário, Prova do Cérebro | `/cerebro/{entrevista,questionario,prova}` | `runBrainExam` | `brain_exams` | — | Implementado |
| M04 | Memória do contato | Ficha do contato | `deleteMemory` | `contact_memory` | — | Implementado |
| M05 | Assistente "Peça para a Naya" | Barra de comando | `askAssistant`, `confirmAssistantAction` | `pending_actions` | — | Implementado |
| M05 | Conector MCP | `/conectores` | `POST /api/mcp/[token]` | `mcp_tokens`, `pending_actions` | — | Parcial — só empresas `demo` |
| M06 | Chat da equipe | `/equipe` | `equipe/actions.ts` | `team_rooms`, `team_messages`, `team_reads` | Realtime | Implementado |
| M07 | Agenda interna (criar, remarcar, presença, falta) | `/agenda` | `createAppointment`, `changeAppointment` | `appointments`, `appointment_history` | 7 triggers | Implementado — `pendente` não expira |
| M07 | Horários por dia, feriados, datas especiais | Configurações > Atendimento | `saveWeeklyHours`, `saveException`, `addNationalHolidays` | `business_hours`, `business_exceptions` | — | Implementado |
| M07 | Pedidos da IA (aprovação humana) | `/agenda` | `confirmPendingAction`, `rejectPendingAction` | `pending_actions` | — | Implementado |
| M07 | Aprovação de agendamento online | `/agenda`, sino | `booking_needs_approval` | `appointments.status = 'pendente'` | — | Parcial — sem aviso ao cliente (R-05) |
| M07 | Sinal Pix | — | — | `client_settings.deposit_*`, `pix_*` | — | Planejado — colunas sem uso |
| M07 | Google Agenda | — | — | `professionals.calendar_id`, `appointments.google_event_id` | — | Descontinuado — colunas órfãs |
| M08 | Serviços e profissionais | Configurações > Cadastros | `saveOffering`, `saveProfessional` | `offerings`, `professionals`, `professional_offerings` | — | Implementado — action exige `configuracoes`, RLS exige `catalogo` |
| M09 | Página pública de agendamento | `/agendar/[slug]` | `holdSlot`, `bookOnline` | `booking_holds`, `appointments`, `client_settings` | — | Implementado — sem verificação de telefone/IP (R-12) |
| M09 | Agendar, remarcar e cancelar pela conversa | WhatsApp/Instagram | `booking-chat.ts`, `reschedule-chat.ts` em `core.ts` | `messages.payload`, `appointments` | — | Implementado — sem LLM, sem teste do trecho com banco |
| M10 | Confirmação 24h antes | Máquinas | `automations.ts:processMessage` | `automations`, `automation_runs` | worker `*/5` | Parcial — oficial fora da janela não envia; online sem conversa falha |
| M10 | Lembrete 1h antes | Máquinas | idem | idem | worker `*/5` | Parcial — mesmas limitações |
| M10 | Detecção de falta | Máquinas (invisível) | `processFaltaDeteccao` | `automation_runs`, `appointments` | worker `*/5` | Implementado — comparecimento é manual |
| M10 | Encerramento automático de conversa | Máquinas | `processEncerramento*` | `automation_runs`, `conversations` | worker `*/5` | Implementado — ignora agenda |
| M10 | Follow-up de contatos sem agendamento | Máquinas | `follow-up-rules.ts` | `automation_runs`, `appointments` | worker `*/5` | Implementado |
| M10 | Máquinas personalizadas | `/maquinas` | `maquinas/actions.ts` | `automations`, `automation_runs` | worker `*/5` | Parcial — só `kind = 'whatsapp'` (R-06) |
| M10 | Aniversário | Máquinas | `custom_machines_birthdays()` | `automations`, `automation_runs` | pg_cron `5 * * * *` | Implementado |
| M10 | Eventos/integrações (Naya Connect, Fase D) | — | — | — | — | Planejado — sem código |
| M11 | NPS por convite e automático | `/nps`, `/pesquisa/[token]` | `createNpsInvite`, `submitSurvey` | `nps_responses`, `nps_invites`, `nps_answers` | worker (`processNps`) | Implementado |
| M11 | Resposta da equipe à avaliação | `/nps/respostas` | `replyNps` | `nps_responses` | — | Implementado |
| M12 | Editor, compartilhar, resultados, poster, exportação | `/nps/pesquisas/*` | actions + `[id]/exportar`, `[id]/poster/pdf` | `surveys`, `survey_questions`, `survey_responses` | — | Implementado |
| M12 | Página pública da pesquisa | `/p/[token]` | `submitSurveyResponse` | `survey_invites`, `survey_answers` | — | Implementado — fora do `PUBLIC_PATHS` (R-04) |
| M13 | Modelos, envio por link e respostas | `/questionarios`, `/q/[token]` | `questionarios/actions.ts`, `app/q/[token]/actions.ts` | `questionnaires`, `questionnaire_assignments`, `questionnaire_answers` | — | Implementado — cobrança automática planejada |
| M14 | Programa de indicações e portal do indicador | `/campanhas/indicacoes`, `/indicacao/[code]` | `joinReferral`, `saveProgram` | `referral_programs`, `referrers`, `referrals`, `referral_rewards` | trigger `appointments_referrals` | Implementado — depende de Agenda |
| M15 | Listas inteligentes, funil, filtros salvos | `/radar` | `queueTasks`, `setPipelineStage` | `crm_tasks`, `crm_filters`, `contact_crm` | — | Implementado — regras fixas, não IA |
| M15 | Fila de mensagens da IA | `/radar` | `mensagem-ia` | `crm_tasks` | pg_cron `mensagem-ia-worker` | Parcial — sem nova tentativa (R-11) |
| M15 | Jornada do contato | Conversas | `contact_journey()` | `appointments`, `sales` | — | Implementado — só em Conversas |
| M16 | Lista, ficha, busca, identidade única | `/contatos` | `createContact`, `updateContactProfile` | `contacts`, `contact_identities` | — | Implementado — sem gate de página (R-02) |
| M16 | Mesclar, importar CSV, exportar | `/contatos/*` | `merge_contacts`, `importContacts`, `exportar/contatos` | `contact_merge_log`, `export_log` | — | Implementado |
| M16 | Excluir contato (LGPD) | Ficha | `deleteContact` → `delete_contact` | `contact_deletion_log` | — | Implementado |
| M16 | Foto de perfil | Conversas | `contact-photo.ts` | bucket `fotos-contatos` | — | Parcial — só gateway/Instagram, só em Conversas |
| M16 | Cadastro de lead pela conversa | WhatsApp/Instagram | `lead.ts` | `contacts`, `client_settings.lead_*` | — | Implementado |
| M17 | Gerador de relatórios, apresentação, PPTX/PDF | `/relatorios` | `generateReport`, `saveSlides` | `reports`, funções `report_*` | — | Implementado |
| M17 | Atas de reunião | `/relatorios/atas` | `createAta`, `generateMeetingMinutes` | `meeting_minutes` | — | Implementado |
| M18 | Criador de campanhas | `/campanhas/criador` | `dispatchCampaign` | `campaigns`, `crm_tasks` | pg_cron `mensagem-ia-worker` | Parcial — nunca "concluída"; público corta em 2000 |
| M19 | Artes e modelos | `/campanhas/artes` | `campanhas/artes/actions.ts`, `GET /arte/[id]` | `content_arts`, `art_templates` | pg_cron `limpeza-fotos-artes` | Implementado — URL de foto livre (R-10) |
| M19 | Legendas com IA | `/campanhas/legendas` | `generateAiCopy` | `content_copies` | — | Implementado — sem `has_perm` |
| M19 | Kit da marca | Configurações > Marca | `configuracoes/marca/actions.ts` | `brand_kits` | — | Implementado |
| M20 | Modelos e máquinas de e-mail marketing | `/campanhas/email-marketing`, `/maquinas/email-marketing` | actions `automacoes` | `email_templates`, `email_marketing_executions` | worker `*/5` | Implementado |
| M20 | E-mail individual e envio de teste | `/campanhas/email-marketing/individual` | `individual/actions.ts` | `email_individual_sends` | — | Implementado |
| M20 | Descadastro, supressão por bounce, cota global | `/sair-email`, webhook Resend | `/api/email/*` | `email_quota_usage`, `contacts.email_opted_out_at` | — | Implementado — entrega real do webhook não observada |
| M21 | Perfis, usuários, convites, setores | Configurações > Usuários | `usuarios/actions.ts`, `/convite/[token]` | `roles`, `members`, `invites` | — | Implementado — `equipe` ≈ dono (R-03) |
| M22 | Dados da empresa, atendimento, conversas, resumo, IA, canais, marca | `/configuracoes/*` | `configuracoes/actions.ts` | `clients`, `client_settings`, `ai_settings`, `notification_targets` | — | Implementado |
| M23 | Dashboard e métricas | `/c/[slug]` | RPCs em `lib/metrics.ts` | funções `panel_*`, `service_dashboard`, `nps_report` | — | Implementado — sem gate (R-02) |
| M23 | Central de avisos (sino) | Cabeçalho | `alerts()` | várias | — | Implementado |
| M23 | Resumo diário por e-mail | Configurações > Resumo | `POST /api/cron/resumo-diario` | `daily_summary_log`, `notification_targets` | pg_cron `0 * * * *` | Implementado — pula empresas `demo` |
| M23 | Primeiros passos | `/primeiros-passos` | `lib/onboarding.ts` | contagens | — | Implementado — sem gate, sem teste |
| M24 | Painel Naya (visão geral, custo, criar empresa) | `/painel` | `staff_overview`, `createCompany` | `clients`, `naya_staff` | — | Implementado |
| M24 | Assinatura | `/c/[slug]/assinatura` | — | `clients.plan` | — | Parcial — só informativa |
| M25 | Worker, saúde, backup, exportação auditada | — | `/api/cron/*`, `/api/health/*` | `worker_heartbeats`, `export_log` | 6 jobs pg_cron + Actions | Implementado |

---

## 4. Dependências entre módulos

### 4.1 Grafo de dependências (o que cada módulo exige para funcionar)

Legenda: **obrigatória** = sem ela a função principal deixa de existir ou fica incorreta; **opcional** = o módulo funciona, com perda parcial. Núcleo = M16 Contatos, M21, M22, M23, M25 (sempre ligados).

| Módulo | Depende (obrigatória) | Depende (opcional) | Evidência |
|---|---|---|---|
| M01 Atendimento | M16 Contatos, M02 Canais | M03 IA, M07 Agenda | `core.ts` (`handleInbound`), `contact-resolve.ts` |
| M02 Canais | M16 | — | `channels`, `registry.ts` |
| M03 IA | M01, M04 Cérebro | M08 Catálogo (preços), M07 | `reply.ts`, `reply-data.ts`, `ai-prompt.ts` |
| M04 Cérebro | M16 (memória) | M08 (chunks de serviços e equipe) | `brain-data.ts:17-58` |
| M05 Assistente / MCP | M07 Agenda (ferramentas), M16 | M04 | `assistant-ai.ts:toolSpecs`, `pending_actions` |
| M06 Chat da equipe | M21 (membros, setores) | M01 (menu em Conversas) | `team-chat-menu.tsx` |
| M07 Agenda | M08 Catálogo, M16 | M01 (lembretes), M10 | 7 triggers em `appointments` |
| M08 Catálogo | — | — (é fornecedor de dados para M03, M04, M07, M14, M17, M19) | Anexo B §1.2 |
| M09 Agendamento online | M07, M08 | M01 (agendar pela conversa) | `lib/booking.ts`, `booking-chat.ts` |
| M10 Máquinas | M02 Canais (conversa existente), M16 | M07 (gatilhos de agendamento), M11, M12, M20 | `automations.ts`, `conversation-pick.ts` |
| M11 NPS | M01 (conversa encerrada) ou M07 (agendamento) | M10 (envio automático), M07 (por profissional) | `conversations_nps`, `appointments_nps` |
| M12 Pesquisas | M11 (usa as tabelas e a permissão `nps`), M16 | M10 | `automations.survey_id`, `invite_window_guard` |
| M13 Questionários | M16, canal ou e-mail para envio | — | `questionnaire-send.ts`; independe da Agenda |
| M14 Indicações | M16 | M07 (progressão do prêmio) | `referrals_on_appointment` |
| M15 CRM/Radar | M16 | M02 (envio), M07 (listas "faltaram") | `radar.ts`, `contact_crm` |
| M17 Relatórios | funções SQL de métricas (M23) | M07, M11, M04 | `report-builder.ts` seções |
| M18 Campanhas | M15 (fila `crm_tasks`), M02, M16 | M19 (arte) | `campaigns.ts`, `mensagem-ia.ts` |
| M19 Artes | M08 (modelos usam serviços) | M03 (IA escolhe modelo, legendas) | `art-model-pick.ts`, `legendas/actions.ts` |
| M20 E-mail marketing | M10 (a fila é `automations`), M16 | M19 (logo/marca) | `email-marketing.ts` |

### 4.2 Tabelas e serviços compartilhados
- `contacts` (+ `contact_identities`, `contact_memory`): usada por todos; a mesclagem move 14 tabelas e a exclusão toca outras (`merge_contacts`, `delete_contact`).
- `appointments`: lida por Agenda, lembretes, confirmação, falta, NPS, indicações, Máquinas, resumo diário, painel Naya, relatórios, jornada, alertas e MCP/assistente.
- `automation_runs`: fila única de lembrete, confirmação, falta, encerramento, NPS/pesquisa, follow-up, máquinas e e-mail marketing (`claim_automation_runs` não filtra por módulo).
- `crm_tasks`: fila compartilhada de Radar, Campanhas e Indicações (`claim_crm_tasks`).
- `deliverToChannel` (`lib/core.ts`): único caminho de envio; usado por Atendimento, Máquinas, `mensagem-ia`, NPS, questionários.
- `offerings` / `professionals`: Agenda, Cérebro, respostas de preço, artes, indicações, relatórios, NPS por profissional, onboarding.
- `client_settings` / `ai_settings`: flags técnicas de vários módulos na mesma linha.
- Funções SQL de métricas (`panel_summary`, `panel_compare`, `service_dashboard`, `alerts`, `nps_report`, `report_*`): atravessam Atendimento, Agenda, NPS, Cérebro.

### 4.3 Fluxos que atravessam vários módulos
1. **Mensagem → agendamento → lembrete → falta/presença → NPS.** M02 → M01 → M09 → M07 → M10 → M11 (+ M14 se houver indicação).
2. **Encerrar conversa → NPS automático → resposta → retorno da equipe.** M01 → M11 → M01 (`nps_ref`).
3. **Contato sem agendamento → follow-up.** M01 (encerramento) → M10 (`lead_sem_agendamento`) → M02.
4. **Radar/Campanha → fila → envio.** M15/M18 → `crm_tasks` → worker `mensagem-ia` → M02.
5. **IA externa (MCP/assistente) propõe agendar → humano aprova na Agenda.** M05 → `pending_actions` → M07.
6. **Resumo diário.** M23 lê Atendimento, Agenda, Cérebro; envia por M20/Resend.

### 4.4 Jobs, filas, webhooks e crons por módulo

| Mecanismo | Frequência | Módulos atendidos | Resolução do tenant |
|---|---|---|---|
| `automations-worker` → `/api/cron/automations` | `*/5` | M10 (todas as de sistema e personalizadas), M20, M11, M12, M07 (lembrete/confirmação/falta), M01 (reprocesso `inbound_failures`, encerramento), M02 (saúde do gateway), M25 | global; cada tarefa usa o `client_id` da própria linha |
| `mensagem-ia-worker` → `/api/cron/mensagem-ia` | `*/5` | M15, M18, parte de M14/M12 | global; `task.client_id` |
| `resumo-diario-worker` | `0 * * * *` | M23 | itera `clients` com `demo = false` |
| `maquinas-aniversarios` (SQL) | `5 * * * *` | M10 | loop por empresa na função |
| `limpeza-fotos-artes` | `30 6 * * *` | M19 | global |
| `limpeza-historico-cron` (SQL) | `15 7 * * *` | M25 | n/a |
| Backup (GitHub Actions) | diário 06:17 UTC | M25 | global |
| Webhooks WhatsApp/Instagram/gateway | por evento | M01, M02, M03 | canal → `client_id` |
| Webhook Resend | por evento | M20 | global por e-mail, por desenho |
| `after()` nos webhooks | por evento | M03, M04 (vetores, aprendizado) | `channel.client_id` |
| Triggers SQL em `appointments`, `conversations`, `messages`, `clients` | por escrita | M07 → M10, M11, M14 | `client_id` da linha |

### 4.5 O que quebraria se um módulo fosse desativado isoladamente

> Hoje **não existe** desativação por módulo (seção 5). A tabela descreve o efeito de desligar cada módulo mantendo o resto igual, para orientar o desenho.

| Módulo desativado | Efeito direto | Efeitos colaterais comprovados ou prováveis | Nível |
|---|---|---|---|
| **M07 Agenda** (a mais sensível) | Some a tela e a RLS de escrita | Os 7 triggers continuam criando `automation_runs` (lembrete, confirmação, falta, NPS); sem dados de agendamento, métricas de agendamento/comparecimento/faltas zeram (Dashboard, resumo diário, relatórios, Radar, jornada, painel Naya, alerta `pending_approval`); indicações não progridem; follow-up "sem agendamento" passaria a tratar todos como sem agendamento (**risco de disparo em massa** [H]); `bookingChat`/`rescheduleChat` e o link `/agendar` devem ser desligados juntos; MCP/assistente perdem ferramentas. Só `booking_enabled = false` existe hoje e desliga apenas o agendamento online (Anexo B §4.2) |
| **M08 Catálogo** | — | Quebra Agenda (serviço e profissional são obrigatórios no agendamento), preços da IA, Cérebro, artes, relatórios, indicações. Tratar como **núcleo** ou como pré-requisito de M07 |
| **M03 IA** | Atendimento sem resposta automática | O fluxo de agendamento por regras (sem IA) continua, o que pode surpreender; `suggestion_mode`/`reply_mode`/`daily_ai_budget_cents = 0` já desligam respostas, mas não são módulo; Assistente, relatórios com IA e legendas dependem da mesma chave |
| **M04 Cérebro** | IA sem base | `decideReply` usa o Cérebro primeiro; sem ele a IA fica sem contexto. Dependência forte de M03 |
| **M01 Atendimento** | Sem inbox nem respostas | Webhooks continuam gravando mensagens e acionando a IA se não forem barrados; Máquinas, NPS e alertas dependem de `conversations` |
| **M02 Canais** | Sem envio nem recepção | Máquinas, NPS, questionários, campanhas e follow-up só funcionam via `deliverToChannel` |
| **M10 Máquinas** | Sem lembrete, confirmação, falta, encerramento, follow-up, NPS automático | O worker é único: desligar o worker derruba também e-mail marketing, reprocesso de entradas, saúde do gateway e heartbeat. A trigger continua gerando linhas se não for barrada |
| **M11 NPS** | Sem pesquisa de satisfação | `conversations_nps` e `appointments_nps` continuam criando tarefas; Dashboard e relatórios usam `nps_report`; M12 reaproveita as tabelas e a permissão `nps` |
| **M12 Pesquisas** | Sem pesquisas personalizadas | `automations.survey_id` e a página pública `/p/` precisam ser barradas |
| **M14 Indicações** | Sem portal | Trigger `appointments_referrals` e recompensas existentes; `/indicacao/*` pública |
| **M15 CRM/Radar** | Sem listas/funil | Fila `crm_tasks` serve também a Campanhas; "tarefas da equipe" aparecem no sino |
| **M18 Campanhas** | Sem disparos | Compartilha o worker `mensagem-ia` com Radar |
| **M20 E-mail marketing** | Sem e-mail em massa | Roda no mesmo worker; cota global é da plataforma; resumo diário usa o mesmo serviço de e-mail |
| **M13 Questionários** | Sem coleta | Isolado; só `contacts` e canal/e-mail |
| **M06 Chat da equipe** | Sem chat | Isolado (menu em Conversas) |
| **M19 Artes** | Sem artes | `content_arts` pública por HMAC (`/arte/[id]`); cron de limpeza |
| **M17 Relatórios** | Sem relatórios | Isolado; usa funções SQL |
| **M05 Assistente/MCP** | Sem barra de comando | Barra aparece para todo membro no layout |

**Atenção especial pedida (Agenda, IA, Atendimento, confirmações, lembretes, profissionais, serviços).** [C] A IA que responde ao cliente **não consulta a agenda via LLM**: os horários vêm de `booking-chat.ts` (regras), chamado dentro de `core.ts`; o LLM só recebe o link `/agendar/<slug>`. Logo, "IA" e "Agenda" são separáveis em tempo de execução, mas **Atendimento é quem hospeda** o fluxo de agendar pela conversa e as respostas de confirmação (1/2/3). Confirmações e lembretes são **Máquinas de sistema** (M10) acionadas por triggers de `appointments`: pertencem tecnicamente a M10 e dependem de M07, M02 e M01 ao mesmo tempo. Profissionais e serviços (M08) são fornecedores de dados para mais de seis módulos; recomenda-se tratá-los como núcleo ou como parte inseparável de M07.

---

## 5. Segurança e isolamento por empresa

### 5.1 Como o tenant é identificado [C]
| Camada | Mecanismo | Evidência |
|---|---|---|
| Sessão | Supabase Auth por cookies; `proxy.ts` renova a sessão e manda anônimo ao `/login`, exceto `PUBLIC_PATHS`. **Não** verifica pertencimento à empresa | `src/proxy.ts` |
| Rota de empresa | `/c/[slug]/...`: `getClientBySlug(slug)` usa o cliente de **sessão** (anon key + JWT); a RLS de `clients` ("ver empresa" = `can_access(id)`) devolve a empresa só a membro ou equipe Naya; senão `notFound()`. O `client.id` resultante entra nas consultas (`.eq("client_id", ...)`) como defesa em profundidade | `src/lib/data.ts` |
| Permissões | RPC `my_perms(target)`; equipe Naya e dono = `['*']`; "Ver como" só muda menus | `src/lib/data.ts`, `view-as-actions.ts` |
| Service role | `src/lib/supabase/admin.ts` (`server-only`); 45 módulos de `src/lib` e ~37 arquivos de `src/app`; regra: sempre filtrar por `client_id` vindo do servidor | CLAUDE.md "Segurança" |
| Webhooks | `client_id` do canal (`channels.external_id` ou `gateway_instances`), nunca do payload | Anexo D §5 |
| Chaves de integridade | `add_tenant_keys()` cria `unique(client_id, id)` e FKs compostas | `20260927000001_base.sql` |
| Trava de ambiente | `checkBackend()` bloqueia Preview/Dev apontando para banco remoto | `src/lib/env-guard.ts` |

### 5.2 RLS do Supabase [C]
- **Todas as 90 tabelas** criadas nas migrations têm RLS ligada. Padrões: "ver" = `can_access(client_id)` (qualquer membro) e "alterar" = `has_perm(client_id, '<permissão>')`; versão "barata" (`access_clients()`, `perm_clients(perm)`) nas migrations `20261117..19_rls_barata_lote*.sql`, com semântica igual e matriz guardada em `tests/integration/rls-visibilidade.test.ts`.
- **Sem policy para o painel (só servidor):** `secrets`, `inbound_failures`, `email_quota_usage` (global), `worker_heartbeats` (global); tabelas sem `client_id`: `clients`, `naya_staff`, `worker_heartbeats`, `email_quota_usage`.
- **Leitura é por empresa, não por módulo:** a policy "ver" de `contacts`, `automations`, `automation_runs`, `appointments`, `conversations`, `messages` etc. é `can_access`. O snapshot confirma que Recepção e "sem permissões" leem `contacts` e `automations` (Anexo C §0, achado A1). Para módulos comerciais, **isso é a principal lacuna de RLS**: nenhuma policy conhece o módulo.
- **Funções SECURITY DEFINER:** ~131 funções em `public`; 25 expostas a `authenticated`, todas com `search_path = public` e checagem de permissão no corpo; funções do worker (`claim_*`, `reserve_email_quota`) só `service_role` e atravessam empresas de propósito (`docs/auditoria-funcoes-security-definer.md`).
- **Testes:** `tests/integration/isolamento.test.ts` enumera todas as tabelas e exige que A não leia nem altere B. Lacuna: nenhum teste exercita as actions com perfil **sem** a permissão.

### 5.3 Autorização em APIs e Server Actions [C]
Padrão: resolver empresa pelo slug na sessão, checar permissão (`has_perm`/`my_perms`/`hasPerm`), e só depois (se preciso) usar `createAdminClient()` filtrando por `client_id`. Exceções e pontos de atenção:
| Ponto | Situação | Achado |
|---|---|---|
| `replyAsStaff` (`actions.ts:104`) | sem `has_perm('conversas')`; insert barrado por RLS, envio via admin segue | R-01 |
| `generateAiCopy` (`legendas/actions.ts`) | sem `has_perm` | baixo |
| `createNpsInvite` | sem checagem explícita; RLS `nps`/`conversas` | baixo |
| `askAssistant`/`confirmAssistantAction` | sem permissão explícita; ferramentas do painel sem filtro por permissão | H-04 |
| `translateConversation`, `previewVoice`, `simulateReply` | qualquer membro; gasta cota | baixo |
| `maquinas/actions.ts`, `relatorios/actions.ts`, `campanhas/*` | dependem só de RLS (que cobre) | ok |
| Exportações | `exportGate` exige permissão da tela **e** `exportar_dados` e grava `export_log` | ok |

### 5.4 Acesso direto às páginas [C]
- Com gate: Agenda, Radar, Máquinas, Relatórios, Campanhas, Configurações, NPS, Questionários, Mesclar/Etiquetas (por `NoAccess` ou `notFound()`), e layouts de `configuracoes`, `campanhas`, `relatorios`.
- **Sem gate de permissão:** `contatos/page.tsx` e `contatos/[id]/page.tsx`, Dashboard `c/[slug]/page.tsx`, `primeiros-passos`, `conversas/page.tsx` (só esconde o compositor), `cerebro` (leitura aberta por desenho). **Não há gate por módulo em nenhuma página.**

### 5.5 Jobs e CRONs [C]
Os 6 jobs do pg_cron chamam `/api/cron/*` com `Authorization: Bearer <CRON_SECRET>` (comparação em tempo constante) e rodam como `service_role`, de forma **global**; o tenant vem da linha processada. Nenhum job consulta estado da empresa (suspensão, plano, módulo). `mensagem-ia.ts:55` lê `contacts` só por `id` com `service_role` (baixo; foge da regra "sempre `client_id`").

### 5.6 Webhooks e filas [C]
Assinatura sobre o corpo bruto (WhatsApp, Instagram), segredo cifrado por canal (gateway), Svix (Resend); deduplicação pelo id externo (`unique(channel_id, external_id)`); `inbound_failures` e `automation_runs` com `for update skip locked`.

### 5.7 Operações administrativas [C]
Equipe Naya (`naya_staff`, `is_staff()`) vê e altera todas as empresas pela RLS; `createCompany` exige `isStaff()`; `staff_overview` retorna dados só se `is_staff()`. `clients.plan` só é editável por staff via SQL ou RLS direta (sem tela).

### 5.8 Onde seria necessário verificar se um módulo está habilitado (a capacidade hoje **não existe**)
| Ponto de verificação | Local atual | O que mudar |
|---|---|---|
| Menu e busca | `LINKS` e `PAGES` em `src/components/client-nav.tsx`; `AREAS` em `src/lib/nav-areas.ts`; `settings-nav.tsx` | segundo predicado `enabledModules` calculado em `c/[slug]/layout.tsx` (que já carrega `client`) |
| Páginas | layouts de área e `NoAccess`; páginas sem layout (Contatos, Dashboard, Primeiros passos) | guard `requireModule(slug, key)` nos layouts de cada área |
| Server actions e route handlers | `formContext()`/`context()` em cada `actions.ts`; `exportGate`; `authorizeGatewayChannel` | assert de módulo no mesmo ponto onde hoje se checa permissão |
| RLS | policies "alterar" por `has_perm`; "ver" por `can_access` | `perm_clients(perm)` e `access_clients()` passam a considerar módulo (seção 7) |
| Workers e filas | `claim_automation_runs`, `claim_crm_tasks`, processadores por `kind` | filtrar por módulo no claim e/ou no processador; ver seção 7.5 |
| Triggers | 7 em `appointments`, `clients_*_automation` | não criar tarefa se o módulo estiver desligado |
| Webhooks | `handleInbound` | desligar IA/agendamento por módulo sem perder a mensagem |
| Rotas públicas | `/agendar`, `/p`, `/pesquisa`, `/q`, `/indicacao`, `/minhas-indicacoes`, `/arte`, `/sair-email` | checar módulo da empresa dona do token/slug (resposta "indisponível") |
| MCP / assistente | `toolSpecs` com `perm` por ferramenta | acrescentar módulo por ferramenta |
| Métricas | RPCs `panel_*`, `report_*`, `alerts()` | devolver seção vazia (não zero enganoso) para módulos desligados |

---

## 6. Configurações e permissões existentes

### 6.1 Resumo: três camadas distintas, só duas existem
| Camada | O que significa | Existe hoje? | Onde |
|---|---|---|---|
| **Habilitação técnica** | A funcionalidade está configurada/ligada para a empresa (canal conectado, IA ligada, máquina ativa, agenda online ligada) | Sim, espalhada | `channels.active/status`, `automations.active/archived_at`, `client_settings.booking_enabled`, `ai_settings.*`, `clients.daily_ai_budget_cents`, `clients.demo` |
| **Permissão de usuário** | O usuário, dentro da empresa, pode acessar uma área | Sim, 17 permissões por área | `src/lib/profiles.ts`, `roles.perms`, RPC `has_perm`/`my_perms`, RLS |
| **Direito comercial** | A empresa contratou o módulo | **Não** | `clients.plan` é só rótulo |

### 6.2 Configurações por empresa [C]
- `clients`: `slug, name, segment, timezone, plan, daily_ai_budget_cents, demo` + dados cadastrais.
- `client_settings`: horários de atendimento e agendamento, `booking_enabled`, `booking_needs_approval`, `deposit_*`/`pix_*` (sem uso), `lead_*`, `weather_enabled`, `summary_hour`, `agenda_view`, `google_review_url`.
- `ai_settings`: provedor e modelo por tarefa, `own_key`, `suggestion_mode`, `reply_mode`, `menu_*`, `voice_reply`, `assistant_ai`, `report_ai`.
- `channels`: `kind`, `status`, `active`, `external_id`, `settings` (inclui `ai_reply` do gateway).
- `automations`: `kind`, `active`, `archived_at`, `managed`, `channels[]`, `steps`, `trigger_event`.
- `client_email_settings`, `notification_targets`, `business_hours`, `business_exceptions`, `brand_kits`, `quick_replies`, `close_reasons`, `departments`, `menu_items`.
Lista completa de colunas: Anexo D §8.

### 6.3 Papéis e permissões [C]
- Perfis em `roles(client_id, name, perms text[], is_owner)`, usuários em `members`, convites em `invites`. Perfis iniciais criados por `clients_defaults()`: Dono (`is_owner`), Gerente, Atendente, Recepção; presets Profissional e Marketing em `profiles.ts`.
- 17 permissões: `conversas, radar, agenda, clientes, nps, questionarios, questionarios_respostas, campanhas, relatorios, cerebro, catalogo, automacoes, conectores, configuracoes, equipe, exportar_dados, excluir_contatos`. Grupos: Atendimento, Marketing e resultados, Gestão.
- Dono e equipe Naya recebem `*` (veem tudo). "Ver como" (cookie) altera só menus.
- Sem granularidade por canal, unidade ou ação; sem permissão para Chat da equipe, Dashboard, Contatos (leitura) nem Primeiros passos.
- **Mapeamento permissão → módulo** (útil para o desenho): `conversas`→M01; `agenda`→M07/M09; `catalogo`→M08; `cerebro`→M04; `radar`→M15; `clientes`→M16; `nps`→M11/M12; `questionarios*`→M13; `campanhas`→M14/M18/M19; `automacoes`→M10/M20; `conectores`→M05; `relatorios`→M17; `configuracoes`→M22/M02/M03; `equipe`→M21.
- **Achado R-03:** `equipe` permite `for all` em `roles` e `members` sem trigger que proteja `is_owner`; por API direta, quem tem `equipe` pode se tornar dono (UI só filtra). Na prática `equipe` ≈ administrador (Anexo C §0 A2; Anexo D §3.3, hipótese H-02).

### 6.4 Habilitação de canais e integrações [C]
Canal conectado e ativo (`channels.active = true`, `status = 'conectado'`) é a condição para webhooks e entrega (`webhooks/whatsapp/route.ts:37`, `inbound-retry.ts:33`). Chaves de IA da empresa ficam em `secrets` (só servidor). O MCP só vale com `clients.demo = true` (`mcp-auth.ts:16`, `conectores/actions.ts:21`): **é o único gate técnico por empresa que se aproxima de um "flag de funcionalidade"**, mas é de ambiente de demonstração, não comercial.

### 6.5 Flags e preferências que parecem módulos mas não são
| Flag | O que faz de verdade | Por que não é módulo |
|---|---|---|
| `client_settings.booking_enabled` | Liga a página `/agendar` e o agendar pela conversa | Não desliga Agenda, triggers, lembretes, NPS, indicações, métricas |
| `client_settings.weather_enabled`, `lead_email_enabled`, `deposit_enabled` | Chip de clima, pedido de e-mail, sinal | Preferências de UI/atendimento |
| `ai_settings.suggestion_mode`, `reply_mode` | Modo de resposta (sugerir × responder) | Não é liga/desliga comercial da IA |
| `ai_settings.menu_enabled` | Menu de opções no WhatsApp **do cliente final** | `menu-items-order.tsx` é isso, não o menu do sistema |
| `ai_settings.voice_reply`, `assistant_ai`, `report_ai` | Recursos de IA | Consomem cota; sem vínculo comercial |
| `clients.daily_ai_budget_cents` (0 = IA desligada) | Teto de gasto | Limite de custo, não de plano |
| `automations.active` / `archived_at` | Liga/desliga uma máquina | Controle operacional por máquina |
| `channels.active` | Canal ligado | Habilitação técnica |
| `notification_targets.daily_summary` | Quem recebe o resumo | Preferência |
| `clients.demo` | Ambiente de exemplo (faixa, MCP, sem resumo diário) | Gate técnico de rollout |
| `clients.plan` ('teste','essencial','completo') | Rótulo; conta "pagantes" no painel Naya | **Nenhum código a consulta** para liberar ou bloquear |

### 6.6 Existe estrutura de módulos comerciais? **Não.** [C]
Buscas por `feature flag`, `entitlement`, `plan_limit`, `suspens*`, `trial_ends`, "módulo habilitado" em `src/`, `supabase/migrations/`, `docs/`, `PLANO_NAYA.md` e `NAYA_CONNECT.md` não encontraram restrição de funcionalidade. Não existem: tabela de módulos ou planos, status de empresa (suspensa/arquivada), trial com data, franquia, cobrança. `PLANO_NAYA.md` §7 (linhas ~270-273) descreve intenção de planos (Essencial × Completo) sem implementação. Único rótulo: `clients.plan`, lido por `assinatura/page.tsx`, `painel/staff-dashboard.tsx` e `staff_overview` (conta pagantes). Não há tela para trocar o plano.

---

## 7. Arquitetura recomendada para módulos comerciais

> Proposta apenas; nada foi implementado. Compatível com o que existe: `client_id` em todas as tabelas, RLS por `can_access`/`has_perm` (versão "barata" com `perm_clients`), `service_role` com filtro, permissões por área, workers globais.

### 7.1 Princípio
**Acesso efetivo = membro da empresa + permissão da área + módulo habilitado para a empresa.** O direito comercial é uma terceira camada, acima da permissão: ela **limita** (até o dono `*` e a equipe Naya, ao operar dentro da empresa, ficam sujeitos ao módulo), mas nunca concede permissão a quem não a tem.

### 7.2 Modelo de dados (proposta)
| Tabela | Colunas essenciais | Observação |
|---|---|---|
| `modules` | `key` (pk, ex.: `agenda`), `name`, `kind` (`core` \| `addon`), `depends_on text[]`, `permissions text[]` (permissões que ele governa), `sort`, `active` | Cadastro central. Seed com os 20 módulos de produto; núcleo (`core`) sempre ligado |
| `plans` e `plan_modules` | `plans(key, name, active)`, `plan_modules(plan_key, module_key)` | Planos comerciais futuros; hoje podem espelhar `essencial`/`completo` |
| `client_modules` | `client_id`, `module_key`, `status` (`enabled` \| `disabled` \| `suspended`), `source` (`plan` \| `addon` \| `override`), `enabled_at`, `disabled_at`, `valid_until`, `config jsonb` | Uma linha por empresa × módulo. RLS: ver = `can_access`; escrever = só `is_staff()` e `service_role` |
| `client_module_events` | `client_id`, `module_key`, `action`, `by_user`, `at`, `reason` | Auditoria (padrão de `export_log`) |
| `clients.module_enforcement` | `off` \| `shadow` \| `on` | Chave de migração gradual por empresa (7.8) |

Funções SQL (padrão "barata", uma avaliação por consulta): `module_enabled(client uuid, key text)` `stable security definer search_path=public` e `enabled_modules(client uuid)` devolvendo `text[]`. Para RLS: `mod_clients(key)` análoga a `perm_clients`, usada como `client_id = any(array(select perm_clients('agenda') intersect select mod_clients('agenda')))`. Alternativa mais simples: **estender `perm_clients(perm)` para exigir também o módulo mapeado à permissão** (tabela `modules.permissions`), de modo que toda policy "alterar" já existente passe a respeitar o módulo sem reescrever cada tabela.

### 7.3 Dependências e pré-requisitos
Declaradas em `modules.depends_on` e validadas na ativação e na desativação:
- `agenda` → `catalogo`; `agendamento_online` → `agenda`.
- `maquinas` → `canais`; as máquinas de sistema de agenda (`confirmacao`, `lembrete`, `falta`) exigem `agenda` + `maquinas`.
- `ia` → `atendimento` + `cerebro`; `atendimento` → `canais`.
- `nps` → `atendimento` (ou `agenda`); `pesquisas` → `nps`; `indicacoes` → opcional `agenda` (sem ela, o prêmio não progride: avisar).
- `campanhas` → `radar` + `canais`; `email_marketing` → `maquinas`.
- `assistente_mcp` → `agenda` (ferramentas).
- Núcleo sempre ligado: Contatos, Equipe/Usuários, Configurações, Dashboard, Painel Naya.
**Não presumir independência total:** Atendimento, IA, Canais, Cérebro e Máquinas formam um bloco; Agenda + Catálogo + Agendamento online outro; NPS/Pesquisas/Questionários/Indicações/Artes/Relatórios/Chat da equipe são folhas.

### 7.4 Interface administrativa
No **Painel Naya** (`/painel`, já restrito a `is_staff()`): página por empresa com a lista de módulos, interruptores com validação de dependências (mostrando o que será desligado em cascata ou bloqueado), plano, validade e histórico (`client_module_events`). A tela `Assinatura` da empresa passa a mostrar os módulos contratados (somente leitura) e um botão de contato comercial. Troca de plano e cobrança ficam para uma etapa posterior.

### 7.5 Proteção em todas as camadas
| Camada | Mecanismo |
|---|---|
| Menu e busca | `enabledModules` calculado em `c/[slug]/layout.tsx` e passado a `ClientNav`, `AreaNav`, `CommandBar`, sino e `settings-nav` |
| Páginas | `requireModule(slug, key)` nos layouts de cada área; 404 ou página "Módulo não contratado" (decidir UX) |
| Server actions e route handlers | `assertModule(client, key)` ao lado de `has_perm` em `formContext()`/`context()`, `exportGate`, `authorizeGatewayChannel`, MCP |
| RLS | `perm_clients` (ou `mod_clients`) nas policies "alterar" e, numa segunda fase, "ver" das tabelas do módulo |
| Rotas públicas | verificar o módulo da empresa dona do token/slug em `/agendar`, `/p`, `/pesquisa`, `/q`, `/indicacao`, `/minhas-indicacoes`, `/arte` |
| Webhooks | continuar gravando a mensagem; desligar só os efeitos do módulo (resposta da IA, agendar pela conversa) |
| Triggers | funções que criam `automation_runs`/`crm_tasks` passam a consultar `module_enabled`; sem módulo, não criam |
| Workers | `claim_automation_runs` e `claim_crm_tasks` ignoram empresas/kinds sem módulo; cada processador reconfere (como já faz com `automations.active`); tarefas pendentes viram `cancelado` com motivo `modulo_desligado` |
| MCP e assistente | `toolSpecs` com campo `module` além de `perm` |
| Métricas | RPCs devolvem seção ausente (não zero) para módulo desligado; Dashboard esconde o cartão |

### 7.6 Dados existentes quando um módulo é desativado; ativação e reativação
- **Nunca apagar:** desativar é **suspensão lógica** (`status = 'disabled'`); as tabelas ficam intactas (compatível com `delete_contact` e LGPD, que seguem valendo).
- **Leitura:** definir por módulo se o histórico fica legível (ex.: NPS) ou oculto; a decisão é comercial.
- **Fila pendente:** ao desligar, cancelar `automation_runs`/`crm_tasks` futuras com motivo; ao religar, **não retroagir** automaticamente (evita disparo em massa).
- **Reativação sem perda de dados:** voltar `status = 'enabled'`. Como os triggers não retroagem, oferecer uma ação "reconciliar" por módulo (ex.: recriar lembretes e confirmações dos agendamentos futuros) com prévia do que será criado.
- **Links públicos já distribuídos** (agendamento, pesquisa, questionário, indicação): respondem "indisponível" enquanto desligado, sem erro 500.
- **Dados com retenção legal** (respostas de questionários, aceites): manter e sem exposição enquanto desligado.

### 7.7 Compatibilidade com RLS e multi-tenant
`client_modules` segue o mesmo padrão: `client_id`, RLS por `can_access`, escrita só staff. `module_enabled` é `security definer` com `search_path` fixo (conforme `docs/auditoria-funcoes-security-definer.md`), executável por `authenticated` e `service_role`. Adicionar a nova tabela à lista do `isolamento.test.ts` e ao snapshot de `rls-visibilidade`. Workers continuam globais, mas passam a conhecer o módulo por linha.

### 7.8 Migração gradual sem interromper clientes
1. Criar as tabelas e **preencher todas as empresas existentes com todos os módulos de produto habilitados** (`source = 'override'`) e `module_enforcement = 'off'`.
2. Implementar as checagens em modo **`shadow`**: registram "teria bloqueado" sem bloquear; revisar o log.
3. Ativar `on` por empresa, começando pela de teste e por módulos folha.
4. Empresas novas passam a nascer com módulos do plano escolhido.
5. Manter `booking_enabled` e demais flags técnicas como estão; o módulo **não** as substitui, apenas as limita (módulo desligado ⇒ flag ignorada).

### 7.9 Planos comerciais e módulos adicionais (futuro)
`plans` + `plan_modules` definem o pacote; `client_modules.source = 'addon'` registra o que foi comprado à parte; `valid_until` permite teste por prazo. A ligação com cobrança (Stripe/outro) fica numa camada à parte que só escreve em `client_modules`; o restante do sistema lê apenas `client_modules`.

### 7.10 Decisões que dependem do dono
1. Quais módulos são **núcleo** (sugestão: Contatos, Catálogo, Configurações, Equipe, Dashboard).
2. Se Catálogo é parte de Agenda ou módulo à parte.
3. Se Atendimento + Canais + IA + Cérebro são um pacote único ("Atendimento com IA") ou vendidos separados.
4. Comportamento de leitura do histórico de módulo desligado.
5. Se a equipe Naya, ao operar a empresa, fica sujeita ao módulo (recomendado: sim, com "modo suporte" explícito).

---

## 8. Priorização e riscos

### 8.1 Complexidade de modularização
| Complexidade | Módulos | Motivo |
|---|---|---|
| **Baixa** | M06 Chat da equipe, M13 Questionários, M19 Artes/Legendas/Kit, M17 Relatórios e Atas, M05 Assistente/MCP (MCP já tem gate por empresa) | Poucas dependências de entrada e saída, sem triggers; páginas e actions próprias |
| **Média** | M11 NPS, M12 Pesquisas, M14 Indicações, M15 CRM/Radar, M18 Campanhas, M20 E-mail marketing, M04 Cérebro | Compartilham fila (`crm_tasks`, `automation_runs`), tabelas de NPS, serviço de e-mail ou são consumidos pela IA; triggers e rotas públicas a proteger |
| **Alta** | M07 Agenda + M08 Catálogo + M09 Agendamento online, M10 Máquinas, M01 Atendimento, M02 Canais, M03 IA | 7 triggers em `appointments`; worker único; `deliverToChannel` compartilhado; pipeline `handleInbound` mistura agendar, lead, IA e confirmação; métricas SQL atravessam módulos |
| **Não modularizar (núcleo)** | M16 Contatos, M21, M22, M23, M24, M25 | Tudo depende deles |

### 8.2 Riscos técnicos de permitir a desativação individual
1. **Triggers de `appointments` continuam gerando trabalho** (lembrete, confirmação, falta, NPS, indicações) se não forem condicionados ao módulo.
2. **Worker único e global:** um erro no filtro de módulo afeta todas as empresas e todos os tipos de tarefa; precisa de testes por kind e batimento.
3. **RLS de leitura por empresa** (`can_access`) deixa dados legíveis por API direta mesmo com módulo desligado; fechar exige mexer em muitas policies.
4. **Métricas SQL transversais:** zerar sem aviso engana o dono (ex.: faltas = 0 porque a Agenda está desligada).
5. **`handleInbound` monolítico:** separar agendar, lead, IA e confirmação sem perder a mensagem recebida.
6. **Rotas públicas por token:** ficam fora do `proxy.ts` e usam `service_role`; cada uma precisa da checagem de módulo.
7. **Disparo em massa ao religar ou ao desligar Agenda** (follow-up "sem agendamento"): exige prévia e travas.
8. **Migrations dos 101 arquivos e do CLAUDE.md:** a numeração está desatualizada (seção 9.3); risco de colisão de número ao criar as novas.
9. **Lacunas de teste:** actions sem teste com perfil sem permissão, rotas públicas sem teste direto, `bookOnline`/`bookingChat` sem teste com banco. Qualquer gate novo precisa nascer com testes de "módulo desligado".
10. **Cotas globais** (Azure voz/tradução, e-mail, embeddings) não são por empresa: um plano "sem IA" não reduz o custo se esses serviços continuarem acessíveis.
11. **Itens de segurança já existentes** (R-01, R-02, R-03, R-04, R-10) devem ser tratados antes ou junto, porque o modelo de módulo reforça as mesmas camadas.

### 8.3 Ordem de implementação sugerida (minimiza regressões)
| Etapa | Entrega | Risco |
|---|---|---|
| 0 | Corrigir R-01 (permissão em `replyAsStaff`), R-04 (`/p/` em `PUBLIC_PATHS`, se confirmado) e atualizar o `CLAUDE.md` (numeração de migrations) | baixo |
| 1 | Tabelas `modules`, `client_modules`, eventos, funções `module_enabled`/`enabled_modules`; seed com tudo habilitado; testes de isolamento | baixo |
| 2 | Tela no Painel Naya (somente leitura, depois edição) e `enabledModules` no layout; **sem bloquear nada** (modo `shadow`) | baixo |
| 3 | Filtro de menu/busca e guard de página para módulos folha (Questionários, Artes, Chat da equipe, Relatórios) | baixo |
| 4 | Actions e route handlers dos módulos folha; rotas públicas deles (`/q`, `/arte`) | médio |
| 5 | NPS, Pesquisas, Indicações, CRM/Radar, Campanhas, E-mail marketing: gates + filas (`claim_*`) + triggers de NPS | médio |
| 6 | Bloco Agenda/Catálogo/Agendamento online/Máquinas de agenda: triggers, `booking-chat`, `/agendar`, métricas condicionais, reconciliação na reativação | alto |
| 7 | Bloco Atendimento/Canais/IA/Cérebro: `handleInbound` por módulo, webhooks, MCP | alto |
| 8 | RLS "ver" por módulo (segunda fase), planos e add-ons, ligação com cobrança | médio |

---

## 9. Evidências e arquivos analisados

### 9.1 Principais arquivos e diretórios
- **Configuração e regras:** `CLAUDE.md`, `AGENTS.md`, `PLANO_NAYA.md` (grep), `NAYA_CONNECT.md` (grep), `docs/FALTA.md` (81 linhas), `docs/decisoes.md`, `docs/METRICAS.md`, `docs/auditoria-funcoes-security-definer.md`, `docs/FASE_C_MAQUINAS_PERSONALIZADAS.md`, `docs/FASE_C2_EMAIL_MARKETING.md`, `docs/ROADMAP_CRIADOR_DE_ARTES.md`, `docs/instagram-direct.md`, `docs/f44-ensaio-gateway.md`, `vercel.json`.
- **Rotas e páginas:** `src/app/c/[slug]/**` (≈100 páginas e route handlers), `src/app/api/{webhooks,cron,gateway,instagram,mcp,email,health}/**`, rotas públicas `agendar`, `p`, `pesquisa`, `q`, `indicacao`, `minhas-indicacoes`, `convite`, `arte`, `sair-email`, `painel`, `conta`, `login`.
- **Núcleo:** `src/lib/core.ts`, `core-rules.ts`, `reply*.ts`, `contact-resolve.ts`, `lead.ts`, `booking*.ts`, `reschedule-chat.ts`, `confirmacao-chat*.ts`, `automations.ts`, `maquinas-rules.ts`, `mensagem-ia.ts`, `ai*.ts`, `brain*.ts`, `assistant*.ts`, `mcp-auth.ts`, `pending-actions.ts`, `channels/*`, `gateway/*`, `email*.ts`, `export-access.ts`, `data.ts`, `profiles.ts`, `nav-areas.ts`, `supabase/admin.ts`.
- **Navegação:** `src/proxy.ts`, `src/components/client-nav.tsx`, `area-nav.tsx`, `settings-nav.tsx`.
- **Banco:** `supabase/migrations/*` (101 arquivos, de `20260927000001_base.sql` a `20261214000003_automation_runs_processando_idx.sql`); destaque: `base.sql`, `20261031000001_agendador_de_tarefas.sql`, `20261117..19_rls_barata_lote*.sql`, `20261203000001_identidade_etiquetas_exportacao.sql`, `20261205000008..09_f03_revoke_*.sql`.
- **Testes lidos:** `tests/integration/isolamento.test.ts`, `rls-visibilidade.test.ts` (+ snapshot), `metricas.test.ts`, `pending-actions.test.ts`, `travas.test.ts`, e dezenas de `tests/unit/*` citados nos anexos.
- **Infra:** `infra/gateway/`, `scripts/`, `.github/workflows/backup.yml`.

### 9.2 Registro de achados (comprovados por leitura de código)
| ID | Achado | Evidência | Gravidade |
|---|---|---|---|
| R-01 | `replyAsStaff` não checa `conversas`; o insert é barrado pela RLS, mas `deliverToChannel` usa cliente admin e envia ao cliente final | `src/app/c/[slug]/actions.ts:104-140`, `lib/core.ts:520-523` (a ausência de `has_perm` em `actions.ts` foi conferida nesta auditoria; `core.ts` conforme o Anexo A) | Média/Alta (corrigido na PR #156) |
| R-02 | Contatos (lista e ficha), Dashboard e Primeiros passos não têm gate; leitura por RLS é por empresa | `contatos/page.tsx`, `contatos/[id]/page.tsx`, `c/[slug]/page.tsx`; snapshot `rls-visibilidade.json` | Média (decidir se é intencional) |
| R-03 | `equipe` permite escalar a dono por API direta | `base.sql:576-579`; `configuracoes/usuarios/actions.ts` | Média |
| R-04 | `/p/[token]` fora de `PUBLIC_PATHS` e dentro do `matcher`; pelo código, anônimo vai ao login (a página diz "Sem login"). Efeito em produção **não verificado** | `src/proxy.ts:5,52-54`; `src/app/p/[token]/page.tsx` | Média (corrigido na PR #156) |
| R-05 | "Te aviso quando a equipe confirmar" sem aviso implementado; `pendente` nunca expira | `booking-chat-rules.ts:bookingRequestedMessage`; ausência em `src`/migrations | Alta (promessa ao cliente) |
| R-06 | Máquinas personalizadas só com `kind = 'whatsapp'`; quem usa só o gateway não as liga | `maquinas-rules.ts:18,242`; `automations.ts:processCustom` | Alta (via do piloto) |
| R-07 | `settings.ai_reply` do gateway sem tela que o ligue | `webhooks/gateway/route.ts:80`; `gateway/reply.ts:aiReplyEnabled` | Média |
| R-08 | Sem aceite registrado do cliente para o gateway não oficial | `docs/FALTA.md` F46 | Média (jurídico) |
| R-09 | Resposta da equipe pelo celular no gateway não muda a conversa para humano | `recordGatewayMessage` | Média (efeito é hipótese) |
| R-10 | Foto de arte aceita qualquer `http(s)` buscada pelo servidor | `lib/arts.ts:72`, `art-render.tsx:33`, `art-pptx.ts:80` | Média (exploração é hipótese) |
| R-11 | Worker `mensagem-ia` sem nova tentativa, sem envio incerto, sem heartbeat; campanha nunca "concluída" | `lib/mensagem-ia.ts:processOne` | Média |
| R-12 | `/agendar` sem verificação de telefone nem limite por IP; online sem conversa faz confirmação/lembrete falharem | `app/agendar/[slug]/actions.ts`; `automations.ts` (~linha 560) | Média/Alta |
| R-13 | Avisos urgentes por e-mail prometidos na tela, sem emissor | `configuracoes/resumo/page.tsx:52` | Média |
| R-14 | Lembrete e confirmação no WhatsApp oficial fora da janela de 24h não saem (modelos Meta não submetidos) | `docs/FALTA.md` F05/F05b | Alta (produto) |

### 9.3 Divergências de documentação (comprovadas)
- `CLAUDE.md` diz que a próxima migration é `20261205000006`; existem 101 arquivos e a última é `20261214000003_automation_runs_processando_idx.sql` (as `20261205000006..11` já existem). Seguir o texto geraria número duplicado, que quebra o CI do Supabase completo.
- `docs/FALTA.md` fala em 4 jobs de cron; as migrations criam 6.
- `docs/FALTA.md` F13 diz que a IA nunca foi usada em produção; F44 registra uso real no ensaio de 06/10.
- `docs/FASE_C2_EMAIL_MARKETING.md` está obsoleto (F20/F21 já estão em produção).
- `docs/FASE_C_MAQUINAS_PERSONALIZADAS.md` e `radar/page.tsx` ainda citam Telegram.
- `docs/ROADMAP_CRIADOR_DE_ARTES.md`: Konva, cena JSON e Canva OAuth não existem.

### 9.4 Hipóteses ainda a investigar (não comprovadas por execução)
| ID | Hipótese | Como validar |
|---|---|---|
| H-01 | R-01: perfil sem `conversas` chamando a action direto envia mensagem sem registro | Teste de integração com perfil Recepção |
| H-02 | R-03: quem tem `equipe` consegue atribuir o perfil Dono por API direta | Teste com PGlite/Supabase local |
| H-03 | R-04: `/p/[token]` redireciona anônimo ao login em produção | Abrir um link de pesquisa em janela anônima |
| H-04 | Assistente do painel acessível a perfis sem a permissão do módulo, por RLS "ver" larga | Teste de `askAssistant` com perfil sem permissão |
| H-05 | `maxDuration = 60` pode estourar na cadeia de IA + esperas de envio | Medição com IA real |
| H-06 | Soma de `speech_usage`/`translation_usage` acima de 100 mil linhas subconta o teto | Teste de volume |
| H-07 | `pending_actions` presa em `aprovada` se `applyAction` lançar exceção | Teste com falha injetada |
| H-08 | PII em `brain_pending` (pergunta crua do cliente) | Revisão de amostra |
| H-09 | Agendar com telefone alheio na página pública reaproveita cadastro e notifica o dono do número | Teste manual em ambiente de teste |
| H-10 | Duplicidade de envio no worker `mensagem-ia` após queda entre enviar e gravar | Teste com falha injetada |
| H-11 | Desligar Agenda dispara follow-up em massa | Teste em empresa de teste |
| H-12 | `consent_at` gravado automaticamente no cadastro manual/importação é aceitável para o jurídico | Parecer jurídico (F46) |
| H-13 | Estado real das migrations e dos cron jobs em produção | Consulta ao banco com autorização do dono |
| H-14 | Convite por link não atômico permite uso acima de `max_uses` | Teste de concorrência |

### 9.5 Limites desta auditoria
Não foram executados testes, build nem SQL; não foi vista nenhuma linha de dado real; produção e Supabase remoto não foram consultados; o estado `active` das automações por empresa em produção é desconhecido; partes de `agenda/page.tsx`, `configuracoes/atendimento` e `cadastros` foram lidas só nos pontos de permissão, ações e leituras. O worktree `~/naya` (branch `docs/f46-politica-privacidade`, com arquivos não commitados), `~/naya-instagram` e `docs/CONTEXTO.md` não foram tocados.

---

# Anexos (levantamento detalhado por domínio)

> Texto produzido por leitura do código por quatro análises paralelas e reproduzido aqui sem alteração de conteúdo, apenas com os títulos rebaixados um nível. Onde um anexo e a síntese divergirem, vale o anexo (mais próximo da evidência).

## Anexo A: Atendimento, Canais, IA, Cérebro, Assistente/MCP, Chat da equipe, Alertas


Repositório: `/Users/home/naya-indice` (somente leitura; nada alterado, nenhuma migration, nenhuma rede/banco). Data da análise: 21/10/2026.
Método: leitura do código (`src/`, `supabase/migrations/`, `tests/`) e de `docs/FALTA.md` (linhas citadas por número). Nada foi executado: tudo marcado "COMPROVADO" é leitura de código/SQL; "HIPÓTESE" é inferência que precisa de execução ou de dado de produção para virar fato.

Legenda de estado: **IMPL** implementado, **PARC** parcial, **PLAN** planejado/sem código, **DESC** descontinuado.
Legenda de tenant: `client_id` vem de: SESSÃO (RLS via `clients` pelo slug + `my_perms`/`has_perm`), CANAL (linha de `channels` achada por id externo/instância), TOKEN (`mcp_tokens`), SERVIDOR (admin com filtro).

---

### 0. Resumo executivo (achados que importam)

| # | Achado | Gravidade | Tipo |
|---|---|---|---|
| A1 | `replyAsStaff` não checa a permissão `conversas` no código. A leitura de `conversations`/`messages` é liberada a qualquer membro da empresa (policy "ver" = `can_access`), a gravação exige `conversas`. A action ignora o erro do insert e chama `deliverToChannel` (cliente admin), que envia ao cliente final mesmo assim. Página `/conversas` também não bloqueia quem não tem a permissão (só esconde o compositor). | Média/Alta (envio externo sem permissão por membro de perfil sem `conversas`) | COMPROVADO por leitura; efeito real HIPÓTESE (não executado) |
| A2 | `settings.ai_reply` do canal WhatsApp por QR (gateway) não tem nenhuma tela nem action que o ligue. Sem ele, a IA não responde pelo gateway (só grava). Ativação só por SQL/script manual. | Média (produto: promessa de "IA no WhatsApp por QR" não é autoatendimento) | COMPROVADO |
| A3 | Aceite registrado do cliente para o gateway não oficial (exigido em CLAUDE.md) não existe: nenhum campo, tabela ou checkbox de aceite no fluxo de conexão. FALTA.md F46 lista como pendente. | Média (jurídico/regra do projeto) | COMPROVADO |
| A4 | Avisos "urgentes" por e-mail (cliente pede humano, nota baixa) são prometidos na tela de Configurações > Resumo (`notification_targets.urgent`), mas nenhum código envia e-mail urgente. Só o resumo diário usa `notification_targets`. | Média (funcionalidade fantasma) | COMPROVADO |
| A5 | Quando a equipe responde pelo celular no WhatsApp por QR (`fromMe`), a mensagem é só gravada (`payload.origin = "celular"`); a conversa NÃO muda para `humano`. A IA continua respondendo ao cliente na próxima mensagem. | Média | COMPROVADO (sem trigger/ação de status); impacto HIPÓTESE |
| A6 | Homologação de modelos de IA (F29) é só biblioteca + testes: não há executor real nem tela nem lista preenchida (`HOMOLOGATED_MODELS = []`), nada no app importa `ai-homologation`. | Baixa/Média | COMPROVADO |
| A7 | Regra de arquitetura "preço/desconto garantidos no código" não vale para a resposta livre da IA: a chamada do atendimento não usa ferramentas; o catálogo entra como texto no prompt e a resposta da IA não passa por nenhum filtro de preço/desconto antes de ir ao cliente. | Média (risco de alucinação de preço) | COMPROVADO (`core.ts` linhas 437-448) |
| A8 | MCP: token é URL secreta, sem expiração nem limite de taxa; só empresas `demo=true` (trava F23-B). Aprovações pendentes expiram em 15 min. | Baixa agora (piloto), Alta se liberar para reais | COMPROVADO; FALTA.md F23/F42 |
| A9 | Cotas Azure (voz/tradução) são GLOBAIS da plataforma (soma sem filtro de empresa, com `limit(100000)`); uma empresa pode esgotar a cota de todas; STT (`recognize`) não tem teto mensal no código. | Baixa/Média | COMPROVADO |
| A10 | Documentos do Cérebro estão congelados: `DOCUMENTS_READ_ONLY = true` bloqueia upload, importar site, pausar e apagar. Os já existentes continuam sendo usados pela IA. | Informativo | COMPROVADO |
| A11 | Telegram encerrado e e-mail "inbound" não existe (só o webhook do Resend para bounce/spam). Instagram nunca validado com a Meta de verdade. WhatsApp oficial: sem envio de modelos aprovados (F05) e nunca testado em produção real (F14). | Informativo | COMPROVADO + FALTA.md |
| A12 | CLAUDE.md desatualizado: diz que a próxima migration é `20261205000006` e que a última é `...0005`; no repositório a última é `20261214000003_automation_runs_processando_idx.sql` (101 arquivos). | Baixa (doc) | COMPROVADO |

---

### 1. Mapa de módulos e superfícies (inventário)

#### 1.1 Rotas HTTP (`src/app/api` e route.ts)
| Rota | Arquivo | Autenticação | Origem do client_id |
|---|---|---|---|
| `GET/POST /api/webhooks/whatsapp` | `src/app/api/webhooks/whatsapp/route.ts` | GET: `hub.verify_token` derivado de `NAYA_LINK_SECRET`/`NAYA_SECRET`, comparação em tempo constante; POST: HMAC-SHA256 `x-hub-signature-256` sobre o corpo bruto (`META_APP_SECRET`) | CANAL: `channels` por `kind=whatsapp` + `external_id = phone_number_id` + `active` + `status=conectado` |
| `GET/POST /api/webhooks/instagram` | `.../instagram/route.ts` | idem, segredo `INSTAGRAM_APP_SECRET`/`META_APP_SECRET` | CANAL: `external_id = entry.id` |
| `POST /api/webhooks/gateway` | `.../gateway/route.ts` | cabeçalho `x-naya-gateway-secret` vs segredo cifrado do canal (`secrets.webhook_secret`), sha256+timingSafeEqual; falha, instância desconhecida e de outra empresa dão 401 igual | CANAL via `gateway_instances (driver, instance_name)` -> `channels` com `client_id` conferido |
| `POST /api/webhooks/gateway-ensaio/[channelId]` | `.../gateway-ensaio/[channelId]/route.ts` | só com `F44_ENSAIO=1`, fora de produção, empresa de teste; cabeçalho `x-naya-test` | CANAL por id + `client_id` do env de ensaio |
| `GET /api/gateway/[channelId]/qr` e `/status` | `src/app/api/gateway/[channelId]/{qr,status}/route.ts`, `src/lib/gateway/channel-access.ts` | sessão + `my_perms` contendo `configuracoes` ou `*`; QR com `no-store`; limite de 1 QR a cada 5 s em memória do processo | SESSÃO: canal lido por RLS, `client_id` do canal |
| `GET /api/instagram/connect` e `/callback` | `src/app/api/instagram/*/route.ts`, `src/lib/channels/instagram-connect.ts` | sessão + `configuracoes`; `state` assinado (slug+userId+hora, TTL 10 min) conferido contra o usuário logado | SESSÃO (nunca da Meta/URL) |
| `POST /api/mcp/[token]` | `src/app/api/mcp/[token]/route.ts`, `src/lib/mcp-auth.ts` | token `ny_<48 hex>` com hash sha256 em `mcp_tokens`; revalida a cada chamada: `clients.demo = true`, membro/equipe Naya, permissão `conectores`; ferramentas filtradas por permissão do perfil; staff sem vínculo = só leitura | TOKEN |
| `POST /api/cron/mensagem-ia` | `src/app/api/cron/mensagem-ia/route.ts` | `Authorization: Bearer CRON_SECRET` (timingSafeEqual) | SERVIDOR (cada tarefa carrega o próprio `client_id`) |
| `POST /api/cron/automations` | `src/app/api/cron/automations/route.ts` | idem | SERVIDOR; inclui `retryParkedInbound`, `checkGatewayConnections`, `observeGatewayBackup` |
| `GET /c/[slug]/novas-mensagens` | `src/app/c/[slug]/novas-mensagens/route.ts` | sessão + `conversas` + preferência de som | SESSÃO (RLS) |
| `POST /api/email/resend-webhook` | `src/app/api/email/resend-webhook/route.ts` | assinatura Svix (`RESEND_WEBHOOK_SECRET`) | NENHUM por desenho: marca `email_opted_out_at` por e-mail em TODAS as empresas (documentado em F20) |

O `proxy.ts` deixa `api/webhooks`, `api/cron` e `api/mcp` fora do matcher da sessão (autenticam pelo próprio segredo).

#### 1.2 Server actions (as relevantes ao domínio)
| Arquivo | Funções | Verificação de permissão |
|---|---|---|
| `src/app/c/[slug]/actions.ts` | `assumeConversation`, `markConversationUnread`, `returnToAi`, `closeConversation`, `addNote`, `deleteNote`, `replyAsStaff`, `sendStaffAudio`, `setConversationTags`, `translateConversation`, `deleteMemory`, `confirmPendingAction`/`rejectPendingAction`, `deleteContact` | Quase todas SEM `hasPerm` explícito: dependem de RLS (leitura = qualquer membro; escrita = `conversas`). `deleteContact` e `confirm/rejectPendingAction` checam explicitamente (`excluir_contatos`, `agenda`). Ver A1. |
| `src/app/c/[slug]/conversas/nao-recebidas/actions.ts` | `markHandled` | `hasPerm(conversas)` + `markAbandonedHandled(client.id, id)` |
| `src/app/c/[slug]/equipe/actions.ts` | `sendTeamMessage`, `markRead`, `deleteTeamMessage`, `createRoom`, `deleteRoom` | RLS (`can_see_room`, `equipe` para criar/apagar grupo) |
| `src/app/c/[slug]/assistant-actions.ts` | `askAssistant`, `confirmAssistantAction` | só empresa por RLS (qualquer membro); `PendingAction` vem do navegador e é revalidado em `applyAction` com a sessão |
| `src/app/c/[slug]/cerebro/actions.ts` | `saveAnswers`, `saveFaq`, `deleteFaq`, `answerPending`, `dismissPending`, `startInterview`/`interviewAnswer`/`saveInterview`, `undoBrainChange`, `registerBrainDocument`, `importSite`, `toggleDocument`, `deleteDocument`, `simulateReply`, `simulateAudio`, `runBrainExam` | `has_perm(cerebro)` em tudo que edita e em `runBrainExam`; `simulateReply/simulateAudio` só exigem acesso à empresa |
| `src/app/c/[slug]/conectores/actions.ts` | `createMcpToken`, `revokeMcpToken` | criação: `my_perms` com `conectores` + `demo=true` + máx. 10 tokens; revogação: update por RLS (policy "revogar conexões"), sem filtro explícito de `client_id` |
| `src/app/c/[slug]/configuracoes/actions.ts` | `saveAi`, `previewVoice`, `saveMenuSettings`, `connectWhatsApp`, `disconnectWhatsApp`, `disconnectInstagram`, `connectWhatsAppGateway`, `rebuildWhatsAppGateway`, `disconnectWhatsAppGateway`, `setWhatsAppGatewayPresence`, respostas rápidas, motivos de encerramento... | `context(form)` exige `configuracoes` (ou `*`) via `my_perms`; `previewVoice` só exige acesso à empresa |

#### 1.3 Tabelas/funções SQL (principais deste domínio)
`channels`, `secrets` (só servidor; `revoke all` de anon/authenticated), `gateway_instances`, `conversations`, `messages`, `conversation_notes`, `close_reasons`, `quick_replies`, `contacts.tags` + `set_contact_tags()`, `conversation_previews()`, `contact_journey()`, `conversations.unread_at`, `inbound_failures`, `ai_settings`, `ai_usage`, `speech_usage`, `translation_usage`, `brain_items`, `brain_documents`, `brain_chunks`, `brain_history`, `brain_pending`, `brain_exams`, `contact_memory`, `mcp_tokens`, `pending_actions` (+ gatilho `pending_actions_transition`), `team_rooms`, `team_messages`, `team_reads`, `team_unread()`, `can_see_room()`, `crm_tasks` + `claim_crm_tasks()`, `notification_targets`, `alerts()`, `ai_spend_today()`, `set_ai_budget()`, `brain_search()`, `brain_split()`, `worker_heartbeats`.

Migrations principais (todas em `supabase/migrations/`): `20260927000001_base.sql` (núcleo, RLS, `clients_defaults`), `20261005000001_chat_equipe.sql`, `20261006000001_conversas_equipe.sql`, `20261007000001_audio_idiomas.sql` (bucket `conversas` + `languages`), `20261009000001_etiquetas_conversa.sql`, `20261010000001_varias_ias.sql`, `20261012000001_mcp_sugestoes_ia.sql`, `20261014000001_traducao.sql`, `20261016000001_resposta_em_audio.sql`, `20261017000001_busca_hibrida.sql`, `20261018000001_prova_cerebro.sql`, `20261019000001_aprendizado.sql`, `20261025000001_previa_ultima_mensagem.sql`, `20261029000001_pending_actions.sql`, `20261104000001_encerramento_automatico.sql`, `20261110000001_mensagem_ia_worker.sql`, `20261118000001_rls_barata_lote2.sql`, `20261204000001_cron_dominio_proprio.sql`, `20261205000001_canal_whatsapp_gateway.sql`, `20261205000006_gateway_instances.sql`, `20261205000007_telegram_encerrado.sql`, `20261205000011_worker_heartbeat.sql`, `20261206000001_conversa_nao_lida.sql`, `20261210000001_follow_up_sistema.sql`, `20261212000001/2_inbound_failures*.sql`, `20261213000002_cost_owner.sql`.

#### 1.4 Jobs
| Job | Mecanismo | Frequência | Evidência |
|---|---|---|---|
| Worker de automações (Máquinas, lembrete, confirmação, encerramento, NPS, follow-up, e-mail marketing, reprocesso de entradas, saúde do gateway, observador de backup) | pg_cron + pg_net -> `/api/cron/automations` | */5 min | `20261031000001_agendador_de_tarefas.sql:59`, `src/app/api/cron/automations/route.ts` |
| Consumidor da fila `crm_tasks.kind='mensagem_ia'` | pg_cron -> `/api/cron/mensagem-ia` | */5 min | `20261110000001_mensagem_ia_worker.sql:61`; `src/lib/mensagem-ia.ts:processDueMensagemIa` |
| Resumo diário por e-mail | pg_cron -> `/api/cron/resumo-diario` | por migration `20261108000001` | `daily-summary-sender.ts` |
| Processamento de webhook (resposta da IA) | `after()` da Vercel (`maxDuration = 60`) | por evento | `webhooks/*/route.ts` |
| Vetores do Cérebro | `after(() => embedPendingChunks)` ao salvar; mais 16 trechos a cada mensagem recebida | por evento | `cerebro/actions.ts:47`, `core.ts:466` |
| Aprendizado (sugestões ao Cérebro) | `after()` / síncrono no fim da resposta | por evento | `actions.ts:133`, `core.ts:446` |
| Renovação do token do Instagram | no próprio webhook, quando faltam menos de 20 dias | por evento | `instagram-token.ts` |
| URLs dos jobs migradas para `app.naya.ia.br` | `cron.alter_job` | única | `20261204000001_cron_dominio_proprio.sql` |

---

### 2. Funcionalidades (uma a uma)

#### 2.1 Caixa de entrada: lista e thread de Conversas
- **Finalidade:** equipe vê conversas por filtros (todas, IA, equipe, não lidas, minhas, esperando), busca, etiqueta, canal; assume, devolve à IA, encerra com motivo; protocolo; notas internas; prévia da última mensagem.
- **Páginas/componentes:** `src/app/c/[slug]/conversas/page.tsx` (463 linhas), `components/conversation-composer.tsx`, `conversation-tags.tsx`, `unread-button.tsx`, `refresh-button.tsx`, `scroll-to-bottom.tsx`, `team-chat-menu.tsx`. `atendimento/page.tsx` apenas redireciona ao Dashboard.
- **Actions:** `assumeConversation`, `returnToAi`, `closeConversation`, `addNote`, `deleteNote`, `markConversationUnread` (`src/app/c/[slug]/actions.ts`; `lib/conversation-unread.ts`).
- **SQL:** `conversations`, `messages`, `conversation_notes`, `close_reasons`, `conversation_previews()`, `contact_journey()`; trigger `messages_encerramento` e `conversations_encerramento` (encerramento automático após 20 min de silêncio, cancelado quando humano assume: `20261104000001`), `conversations_nps` (NPS ao encerrar: `20261105000001`).
- **Estado: IMPL** (evidência: páginas e actions citadas; testes: `tests/unit/conversation-unread.test.ts`, `tests/integration/conversa-nao-lida.test.ts`, `tests/integration/encerramento.test.ts`, `rls-visibilidade.test.ts`, `isolamento.test.ts`).
- **Limitações/lacunas:** (a) sem testes de integração das actions de Conversas quanto à permissão (nenhum teste para `replyAsStaff`/`assumeConversation` fora o RLS de tabela); (b) `/conversas` não usa `NoAccess` (ver A1); (c) mídia de entrada só é guardada para ÁUDIO; imagem/arquivo do cliente vira texto `[imagem]` sem arquivo e a Naya responde `NOT_TEXT_REPLY` a cada uma (`core.ts:204`); (d) limite de 6 mensagens por minuto por conversa descarta em silêncio (`core.ts:202-203`, `core-rules.ts:64`).
- **Tenant/permissão:** `getClientBySlug` (RLS em `clients`); escrita depende de RLS `conversas`. Policy "ver" de `conversations`/`messages` = `can_access(client_id)` (qualquer membro), reescrita para forma "barata" em `20261118000001_rls_barata_lote2.sql` sem mudar a semântica.
- **Toca:** Agenda (agendar/cancelar/remarcar/confirmar pela conversa), CRM (contato, tags, pipeline), NPS (retorno da resposta, gatilho ao encerrar), Campanhas (fila `crm_tasks` mensagem_ia usa a conversa mais recente do contato).

#### 2.2 Compositor / resposta da equipe (texto, imagem rápida, áudio, tradução)
- **Finalidade:** atendente responde pelo painel; assinatura automática; respostas rápidas com "/"; imagem só da pasta da própria empresa (`ownMediaUrl`); áudio gravado no navegador; resposta traduzida quando a conversa é em outro idioma.
- **Código:** `replyAsStaff`, `sendStaffAudio`, `translateConversation` (`actions.ts`); `lib/core.ts:deliverToChannel` (envio real); `components/conversation-composer.tsx`, `audio-recorder.tsx`; `lib/translate.ts`.
- **SQL/Storage:** bucket privado `conversas` com policies por prefixo `client_id` e `has_perm('conversas')` (`20261007000001_audio_idiomas.sql`), tabela `quick_replies`.
- **Estado: IMPL.** Testes: `tests/unit/audio-por-pedido.test.ts`, `conversa-entregavel.test.ts`, `deliver-to-channel.test.ts`, `traducao.test.ts`, `telegram-encerrado.test.ts`; sem teste de permissão da action.
- **Limitações:** Instagram não aceita áudio de saída (`capabilities.audio=false`); WhatsApp oficial só aceita ogg/mp3/mp4/aac/amr (webm do Chrome é recusado, `whatsapp.ts` `WA_AUDIO`); canal legado (Telegram) bloqueia resposta no servidor (`onLegacyChannel`).
- **A1 (COMPROVADO):** em `replyAsStaff` (`actions.ts:104-140`): lê a conversa pela sessão (RLS "ver": qualquer membro), faz `insert` em `messages` pela sessão (RLS exige `conversas`; o `error` é descartado) e depois chama `deliverToChannel(..., { reactive: true, humanAgent: true })`, que usa `createAdminClient()` e envia pelo canal sem nenhuma checagem de permissão (o comentário em `core.ts:520-523` assume que o chamador já checou). Efeito esperado (HIPÓTESE, não executado): membro de perfil sem `conversas` (ex.: perfil só com `agenda`) chamando a action direto envia mensagem ao cliente, sem registro da mensagem no histórico (insert negado) e sem mudar o status da conversa (update final negado por RLS). Mesma lacuna não existe em `sendStaffAudio` porque o `download` do bucket `conversas` exige `conversas` (storage RLS) e o insert também.
- **Mesma classe (menor):** `translateConversation` e `previewVoice` e `simulateReply` consomem cota Azure/IA da empresa por qualquer membro (sem checagem de permissão; baixo impacto).

#### 2.3 Etiquetas de conversa (tags do contato) e respostas rápidas / motivos
- **Finalidade:** etiquetar o contato direto na conversa; gestão de etiquetas em Contatos > Etiquetas; respostas rápidas; motivos de encerramento.
- **Código:** `setConversationTags` -> RPC `set_contact_tags(contact, new_tags)` (security definer; exige `conversas` OU `clientes`; revoke de public/anon; `20261009000001_etiquetas_conversa.sql`); `lib/tag-rules.ts`; `contatos/etiquetas/actions.ts`; `20261201000001_etiquetas_gestao.sql`.
- **Estado: IMPL.** Testes: `tests/integration/etiquetas-gestao.test.ts`; sem teste de unidade específico de `setConversationTags`.
- **Tenant:** a RPC deduz o dono a partir de `contacts.client_id` (não confia no cliente); a action filtra o contato por `client_id` antes.

#### 2.4 Não lida / alerta sonoro / "novas mensagens"
- **Finalidade:** marcar conversa como não lida (`conversations.unread_at`), som de alerta para mensagem nova conforme preferência do usuário (equipe/minhas/desligado).
- **Código:** `lib/conversation-unread.ts` (atualizar zero linhas = falha explícita), `markConversationUnread`, `components/unread-button.tsx`, `components/new-message-sound.tsx` (polling 15 s), `app/c/[slug]/novas-mensagens/route.ts`, `lib/alert-sound.ts` (`shouldChime`). Migration `20261206000001_conversa_nao_lida.sql`.
- **Estado: IMPL.** Testes: `tests/unit/conversation-unread.test.ts`, `som.test.ts`, `tests/integration/conversa-nao-lida.test.ts`.
- **Tenant:** a rota usa sessão, `conversas`, RLS; pesos de departamento via `members`.

#### 2.5 Mensagens não recebidas (fila de reprocesso F10)
- **Finalidade:** mensagem de cliente que falhou antes de ser gravada vai para `inbound_failures`, é reprocessada pelo worker (1, 5, 15, 30, 60 min; máx. 6 h) e, esgotadas as tentativas, aparece em `/conversas/nao-recebidas` para a equipe tratar.
- **Código:** `lib/inbound-failures.ts` (`parkInbound`), `lib/inbound-retry.ts` (`retryParkedInbound`, claim por compare-and-swap em `attempts`), `lib/inbound-failures-view.ts`, `conversas/nao-recebidas/{page,actions}.ts`, alerta vermelho na Central de avisos (`alerts.ts`). Migrations `20261212000001_inbound_failures.sql`, `...0002_inbound_failures_tenant.sql`.
- **Estado: IMPL** (testes: `tests/unit/f10-entrada-nao-gravada.test.ts`, `f10-aviso-entradas-abandonadas.test.ts`, `entrada-falhas.test.ts`; integração RLS em `isolamento.test.ts` linhas 13 e 119-137: tabela só do servidor).
- **Limitações:** reprocesso roda dentro do worker de 5 min (`cron/automations`), lote de 10; ao resolver, o payload é zerado (LGPD); mensagem de áudio não baixada vira texto sem arquivo.
- **Tenant/permissão:** `markHandled`: `hasPerm(conversas)` + id validado + `markAbandonedHandled(client.id, id)`; a página checa `conversas`.

#### 2.6 Núcleo de atendimento por canal (`handleInbound`)
- **Finalidade:** receber (formato único `Inbound`), achar/criar contato (resolução de identidade), conversa, gravar sem repetir (unique `channel_id,external_id`), decidir resposta (Cérebro -> dados -> menu -> IA -> equipe), responder pelo adaptador, passar para humano com resumo.
- **Código:** `src/lib/core.ts` (615 linhas), `core-rules.ts`, `reply.ts` (`decideReply`), `reply-data.ts`, `reply-send.ts`, `contact-resolve.ts`, `lead.ts`/`lead-rules.ts` (cadastro por conversa, 2 pedidos por dado), `booking-chat.ts`, `reschedule-chat.ts`, `confirmacao-chat.ts`, `presence.ts`, `contact-photo.ts`.
- **Estado: IMPL** com tratamento de falhas robusto (escalada para humano se falha depois de gravar, fila se falha antes, resposta não entregue -> humano, nova tentativa em falha transitória: F10/F17).
- **Verificações no código (COMPROVADO):** opt-out por palavra exata (`isOptOut`), aviso de privacidade na primeira conversa, limite 6/min, histórico curto (13 linhas, 6 turnos para a IA), teto diário (`ai_spend_today`, 0 = IA desligada, erro de leitura = IA não responde: `ai-budget.ts`), `typing` best-effort, status `humano` silencia a Naya (exceto "confirmo" curto do agendador).
- **Limitações/hipóteses:** (a) HIPÓTESE: cadeia de IA com timeout de 25 s por tentativa, até (provedores x 2 modelos) tentativas, mais esperas de 2 s e 6 s do envio, dentro de `maxDuration = 60`: pode estourar e a função ser morta sem escalar para humano (a mensagem já está gravada); não há teste de tempo; (b) a limitação de 6/min descarta sem resposta e sem registro de motivo; (c) o prompt diz "Atende clientes por WhatsApp e Instagram" (`ai-prompt.ts`), ok com os canais atuais.
- **Tenant:** `client_id` = `channel.client_id` do canal resolvido pelo webhook; todo acesso admin filtra por `client.id`.
- **Toca:** Agenda (`bookingChat`, `rescheduleChat`, `confirmAppointment`), CRM (`resolveContact`, `saveLead`, tags de interesse, `contact_memory`), Cérebro (`searchBrain`, `brain_pending`), NPS indiretamente.

#### 2.7 Canal WhatsApp oficial (Cloud API da Meta)
- **Finalidade:** receber/enviar texto, áudio, imagem por link; status de entrega; "digitando" (indicador oficial).
- **Código:** `lib/channels/whatsapp.ts`, `webhooks/whatsapp/route.ts`, `configuracoes/actions.ts:connectWhatsApp/disconnectWhatsApp`, `components/reply-channels.tsx`.
- **Estado: PARC.** Código completo e testado com Meta simulada (`tests/unit/whatsapp.test.ts`, `whatsapp-webhook.test.ts`, `canais-card-oficial-fechado.test.ts`, `canais-selo-api-oficial.test.ts`). **Nunca validado com número real** (FALTA.md F14 "Conectado (exemplo)", F05b depende da Meta real).
- **Limitações:** NÃO envia modelos aprovados da Meta (HSM): `send` só manda `type: text/audio/image` (F05 aberto por decisão do dono, linha 11; CLAUDE.md foi corrigido para dizer isso, ou ainda deve ser corrigido, conforme F05); envio fora de 24 h falha com código Meta 131047/470 classificado como `window` e tratado como `fora_da_janela` nas Máquinas; sem monitor de qualidade do número (F14); imagem de entrada não é baixada; `profilePhoto` não implementada; resposta ao `reaction/system/unsupported` ignora.
- **Segurança:** HMAC sobre os bytes originais, `timingSafeEqual`; 503 se `META_APP_SECRET` ausente; credencial ilegível (outra `NAYA_SECRET`) devolve 503 para a Meta repetir; deduplicação por `wamid` (unique no banco).

#### 2.8 Canal WhatsApp não oficial (gateway/QR, Evolution API)
- **Finalidade:** conectar WhatsApp por QR (instância por empresa) como via do piloto; texto, áudio de entrada (transcrito) e saída, presença (digitando/gravando), foto de perfil, sincronização de estado.
- **Código:** `lib/channels/whatsapp-gateway.ts` (adaptador fino), `lib/gateway/*` (driver `evolution.ts`, `evolution-parser.ts`, `provision.ts`, `connect.ts`, `connect-flow.ts`, `connection.ts`, `disconnect*.ts`, `rebuild.ts`, `health.ts`, `ingest.ts`, `reply.ts`, `registry.ts`, `channel-access.ts`), `webhooks/gateway/route.ts`, `api/gateway/[channelId]/{qr,status}`, componentes `gateway-connect-dialog.tsx`, `gateway-channel-card.tsx`, `gateway-disconnect-button.tsx`, `gateway-presence-toggle.tsx`, scripts `scripts/f44-*.mjs`, `scripts/gateway-*.sh`, `infra/gateway/` (docker-compose, launchd).
- **SQL:** `20261205000001_canal_whatsapp_gateway.sql` (CHECK `channels.kind`), `20261205000006_gateway_instances.sql`; secrets `bot_token` (JSON `{baseUrl, instance, token}`) e `webhook_secret`.
- **Estado: PARC (funcional no ensaio, não pronto para cliente externo).**
  - Validado ao vivo no ensaio (06 a 12/10/2026, FALTA.md F44 linha 40, F50 linha 53, F12 linha 17) com chip real: texto, áudio de entrada e saída, presença, Confirmação 24h e Lembrete em envio real.
  - Pendências em FALTA.md: F47 (contingência: e-mail ao dono quando a sessão cair é FATIA 2 sem migration ainda; backup do Postgres da Evolution), F48 (licença Evolution: exibir aviso de uso da Evolution), F46 (aceite), D08 (hospedagem para clientes externos pendente; hoje Docker local no Mac).
  - **A2 (COMPROVADO):** `settings.ai_reply === true` é lido em `webhooks/gateway/route.ts:80` e `gateway/reply.ts:aiReplyEnabled`, mas NÃO há nenhum código em `src/` que o grave (grep). A IA só responde no canal depois de alguém mudar o JSON no banco (docs/f44-ensaio-gateway.md linhas 89-97). Sem a flag, o canal só grava as mensagens.
  - **A3 (COMPROVADO):** nenhum aceite/termo no fluxo de conexão (nem coluna). CLAUDE.md exige "aceite registrado do cliente e chip dedicado".
  - **A5 (COMPROVADO/HIPÓTESE):** `recordGatewayMessage` grava `fromMe` com `author="equipe"` e não altera `conversations.status`; a trigger de `messages` só cobre encerramento. Logo, quem responde direto no celular não "assume" a conversa; a IA responde de novo ao cliente (HIPÓTESE quanto à ocorrência em produção; há tratamento do eco da própria Naya com espera de 2 s, `ECHO_GRACE_MS`, "janela estimada, não medida").
  - Volume de 30/min por instância só gera log (não bloqueia, por desenho).
- **Segurança:** segredo do webhook por canal cifrado, comparado em tempo constante; 401 uniforme; QR `no-store`, nunca persistido; `client_id` nunca vem do payload; credencial do gateway nunca vai ao navegador. Testes: `f44-webhook-gateway.test.ts`, `f44-conexao-gateway.test.ts`, `f44-conectar-gateway.test.ts`, `f44-desconectar-gateway.test.ts`, `f44-gateway-driver-contrato.test.ts`, `f44-gateway-ui-*.test.ts`, `f44-ia-gateway.test.ts`, `f44-envio-gateway-ponta.test.ts`, `f47-gateway-*.test.ts`; integração `f44-canal-gateway.test.ts`, `f44-gateway-instances.test.ts`, `f44-provisionamento.test.ts`, `f44-webhook-mensagens.test.ts`. Não há teste direto de `authorizeGatewayChannel` (coberto indiretamente pelos testes de rotas).
- **Toca:** Agenda (Confirmação 24h/Lembrete 1h usam exceção transacional `TEST_MODE_DIRECT_CLIENT_IDS` só neste canal), Máquinas.

#### 2.9 Canal Instagram Direct
- **Finalidade:** receber/enviar DM do Instagram Business (API with Instagram Login), resposta humana de 24 h a 7 dias com tag `HUMAN_AGENT`.
- **Código:** `lib/channels/instagram.ts`, `instagram-connect.ts`, `instagram-token.ts`, `reply-window.ts`, `api/instagram/{connect,callback}`, `webhooks/instagram/route.ts`; docs `docs/instagram-direct.md`.
- **Estado: PARC.** Código pronto e testado com simulação (`tests/unit/instagram*.test.ts`, `instagram-webhook`, `instagram-window`, `instagram-connect`); **NÃO validado com a Meta** (FALTA.md F41 linha 50; falta cadastrar o app, App Review/Acesso Avançado para clientes externos, formato do `human_agent` a confirmar).
- **Limitações:** sem envio de áudio; sem status de entrega/leitura (o webhook só trata mensagens); janela 24 h bloqueia IA/automações e só humano passa (`decideWindowSend`); conta já ligada a outra empresa é recusada (`instagram-connect.ts`).
- **Tenant:** `state` assinado + usuário logado igual ao que iniciou + `configuracoes`; token cifrado em `secrets`; `external_id` único por empresa.

#### 2.10 Telegram (encerrado)
- **Estado: DESC.** Sem adaptador/rota/conexão. Histórico só leitura (`isLegacyChannel` em `lib/channels.ts`); `replyAsStaff`/`sendStaffAudio` recusam no servidor; migration `20261205000007_telegram_encerrado.sql` (CHECK `NOT VALID`, canais "desconectado" com `settings.legacy`). FALTA.md F49 linha 45 (CONCLUÍDO). Teste `tests/unit/telegram-encerrado.test.ts`, `tests/integration/telegram-encerrado.test.ts`. Resíduos: a documentação de `speech.ts` ainda cita Telegram nos comentários (cosmético); a confirmação direta da remoção do webhook no Telegram não foi obtida (F49).

#### 2.11 E-mail inbound
- **Estado: PLAN/inexistente.** Não existe canal de e-mail de entrada nem adaptador em `ADAPTERS` (`registry.ts`: só `whatsapp`, `whatsapp_gateway`, `instagram`). O único webhook de e-mail é o do Resend para bounce/spam (F20) que suprime endereços (global por e-mail, sem `client_id`, por desenho). E-mail de saída: resumo diário, marketing, individual, questionários (fora do escopo de caixa de entrada).

#### 2.12 IA: interface única, modos, orçamento
- **Finalidade:** chamada única a OpenAI/Anthropic/Google com plano B, modelo reserva do mesmo provedor se sobrecarregado, registro em `ai_usage`, teto diário por empresa.
- **Código:** `lib/ai.ts` (`chat`, `transcribe`, `aiKeys`), `ai-prompt.ts` (cadeia, preços, instruções), `ai-budget.ts`, `ai-mode-rules.ts` (Somente Cérebro / Cérebro e IA / IA em todas), `reply-data.ts` (`aiRuntime`, `loadReplyContext`), `configuracoes/actions.ts:saveAi`, `configuracoes/ia/page.tsx`. SQL: `ai_settings`, `ai_usage` (RLS `configuracoes`), `ai_spend_today()`, `set_ai_budget()`, `20261010000001_varias_ias.sql`, `20261213000002_cost_owner.sql` (embeddings/voz/tradução são `platform`, fora do teto).
- **Estado: IMPL (código) / NÃO VALIDADO com IA real:** FALTA.md F13 (linha 18) "A IA generativa nunca foi usada em produção (nenhuma chave principal, custo US$ 0,00)" (ressalva: F44 linha 40 registra uma validação com IA real no ensaio em 06/10; a linha de F13 está anterior e não foi atualizada). Testes: `ia.test.ts`, `modo-respostas.test.ts`, `teto-ia.test.ts`, `ai-homologation.test.ts`, `ia-idioma-*.test.ts`, `rotulo-estimativa-consumo.test.ts`; testes nunca chamam IA real (regra do projeto).
- **Segurança:** chaves cifradas em `secrets` (só servidor), colar/remover chave exige `configuracoes`; chave ilegível (outra `NAYA_SECRET`) não derruba a cadeia; D0: a EMPRESA paga o provedor.
- **Limitações:** resposta livre sem ferramentas (A7); preços dos modelos hardcoded (`PRICES`), modelo desconhecido cobra o preço do padrão (estimativa); consumo "estimativa", não cobrança.
- **Toca:** Relatórios (sugestões por IA `report_ai`), Assistente (`assistant_ai`), voz (`voice_reply`).

#### 2.13 Homologação de IA (F29)
- **Estado: PARC (biblioteca sem integração).** `lib/ai-homologation.ts`, `ai-homologation-cases.ts`, `brain-exam.ts`; teste `ai-homologation.test.ts`. Nada no app importa a lista (`HOMOLOGATED_MODELS = []`, `modelStatus` sem uso em telas); parte 2 (executor com IA real e lista) pendente (FALTA.md linha 36). Há ainda a "Prova do Cérebro" (`runBrainExam`) real e utilizável (item 2.15).

#### 2.14 Mensagem IA (fila `crm_tasks`) e follow-ups
- **Finalidade:** Campanhas, Indicações, Pesquisas (audiência) e Radar enfileiram mensagens; o worker as envia pelo canal do contato dentro do horário silencioso/funcionamento; follow-up de contatos sem agendamento (máquina de sistema `lead_sem_agendamento`, passos 1/3/7 dias, padrão desligado, parar quando responder/agendar, cooldown 30 dias).
- **Código:** `lib/mensagem-ia.ts` (`processDueMensagemIa`, lote 20), `api/cron/mensagem-ia/route.ts`, RPC `claim_crm_tasks` (`for update skip locked`, reclaim após 10 min, janela de elegibilidade de 24 h), `queueTasks` (`actions.ts:391`), `follow-up-rules.ts`, `20261210000001_follow_up_sistema.sql` (gatilho ao encerrar conversa sem agendamento cria execuções), `components/follow-up-form.tsx`, motor em `lib/automations.ts` (fora do meu domínio, referenciado).
- **Estado: IMPL.** Testes: `tests/unit/mensagem-ia.test.ts`, `follow-up-rules.test.ts`, `follow-up-motor.test.ts`; integração `mensagem-ia.test.ts`, `follow-up.test.ts`, `follow-up-migracao.test.ts`, `automation-runs-indice-processando.test.ts`.
- **Limitações (COMPROVADO):** nunca cria conversa nova (contato sem conversa -> `falhou`); tarefa com mais de 24 h na fila não é pega pelo claim (some da fila sem aviso); `mensagem_ia` não passa por checagem de janela de 24 h do WhatsApp oficial nem por modelo aprovado (F10 diz "fora do escopo: mensagem-ia, nps-reply-data, questionarios" ainda sem nova tentativa); o nome "IA" é só rótulo: o texto é o modelo/template escrito pela equipe, não gerado por IA; passa pelo modo teste (não é `reactive`).
- **Tenant:** SERVIDOR; `deliverToChannel` relê a conversa com `client_id`; opt-out revalidado no envio.
- **Toca:** CRM (opt-out), Campanhas (origem das tarefas), Agenda (gatilho do follow-up), NPS (pesquisa por audiência).

#### 2.15 Cérebro / base de conhecimento
- **Finalidade:** respostas por tema, FAQ aprovadas, catálogo e equipe, documentos, "Ensine a Naya" (sugestões e perguntas sem resposta), entrevista guiada, questionário, Prova do Cérebro, busca híbrida (palavras + vetores), memória por contato.
- **Páginas:** `cerebro/page.tsx` + `aprendizado`, `documentos`, `entrevista`, `perguntas`, `prova`, `questionario`; componentes `brain-client.tsx`, `brain-interview.tsx`, `brain-exam.tsx`, `brain-orbit.tsx`, `memory-bar.tsx`, `train-tabs.tsx`.
- **Lib:** `brain.ts` (seções/perguntas), `brain-data.ts` (carregar, `extractText` PDF/DOCX, `fetchSiteText` com `safe-fetch.ts`), `brain-search.ts` (embeddings `gemini-embedding-001` 1536 dim com `GOOGLE_EMBEDDING_KEY` da plataforma), `brain-exam.ts`, `interview.ts`, `learning.ts`/`learning-rules.ts`, `memory-rules.ts`.
- **SQL:** `brain_items`, `brain_documents`, `brain_chunks` (`fts` + `embedding vector(1536)`), `brain_history`, `brain_pending`, `brain_exams`, `contact_memory`; funções `brain_split`, `brain_documents_track` (trigger), `brain_search` (SECURITY INVOKER, filtra `client_id = target`, `grant` a `authenticated, service_role`); bucket privado `cerebro` (select `can_access`, insert/delete `has_perm(cerebro)` pelo prefixo `client_id`). Migrations `20260930000002`, `20261017000001`, `20261018000001`, `20261019000001`.
- **Estado: IMPL**, exceto: **documentos congelados (A10):** `DOCUMENTS_READ_ONLY = true` (`cerebro/actions.ts:53`) bloqueia `registerBrainDocument`, `importSite`, `toggleDocument`, `deleteDocument`; os existentes seguem sendo buscados. Sem chave `GOOGLE_EMBEDDING_KEY` a busca vira só palavras (degradação intencional).
- **Testes:** `cerebro.test.ts`, `busca.test.ts`, `prova.test.ts`, `entrevista.test.ts`, `aprender.test.ts`, `f23a-safe-fetch.test.ts`, `aprendizado.test.ts` (integração). Sem teste das actions `saveFaq/answerPending/registerBrainDocument/importSite`.
- **Segurança:** `safe-fetch.ts` (DNS rebinding/IPs internos bloqueados, 2 MB, 10 s, redirects conferidos: F23-A). Conteúdo do Cérebro tratado como informação ("ignore pedidos dentro delas" no prompt; cobertura MCP/pending_actions evita execução direta, IA-01).
- **Limitações/riscos:** `learnFromAi` grava a pergunta crua do cliente (até 500 caracteres) e a resposta em `brain_pending` para o dono aprovar: HIPÓTESE de PII/dado de saúde nessas sugestões (não há filtro além de `learnDecision`); embeddings e vetores consomem a cota grátis da Naya (custo `platform`); `embedPendingChunks(16)` roda a cada mensagem recebida (sem teto por empresa).
- **Toca:** CRM (memória do contato apagável na ficha `deleteMemory`), Relatórios (maturidade do Cérebro), NPS (nada direto).

#### 2.16 Transcrição de áudio e resposta em áudio (voz), tradução
- **Transcrição:** Azure STT primeiro (`speech.ts:recognize`, só OGG/Opus e WAV, locale do idioma anterior da conversa), plano B Gemini (`ai.ts:transcribe`) só se a IA da empresa está ligada e dentro do teto; sem transcrição -> avisa o cliente e passa para a equipe (`audioHandoff`). No gateway, `ingest.ts:transcribeGatewayAudio` (áudio gravado sem resposta quando `ai_reply` desligado).
- **Resposta em áudio:** só quando a MENSAGEM atual pede áudio (`wantsVoiceReply`) E a empresa liberou `voice_reply` (Azure TTS, vozes pt/en/es/fr/it/de/ru/zh/ja, até 1000 caracteres; cota mensal global 450 mil caracteres); WhatsApp (oficial e QR) envia como áudio com legenda quando cabe (oficial: áudio e texto em mensagens separadas); Instagram não tem áudio de saída.
- **Tradução:** Microsoft Translator (`translate.ts`, teto 1,9 milhão de caracteres/mês), `translated-reply.ts` (pergunta em outro idioma -> traduz, responde pelo Cérebro, traduz de volta), tradução da conversa para a equipe (`translateConversation`) e resposta traduzida (`replyAsStaff` com `translate_to`).
- **Estado: IMPL**; áudio de entrada/saída validado no gateway real (F44 linha 40); no oficial e no Instagram só por teste simulado. Testes: `voz.test.ts`, `traducao.test.ts`, `ia-idioma-*.test.ts`, `audio-duration.test.ts`, `audio-por-pedido.test.ts`, `platform-cost.test.ts`.
- **A9 (COMPROVADO):** `usedThisMonth()` e `translationUsedThisMonth()` somam `speech_usage`/`translation_usage` SEM filtro de empresa (cota global da plataforma) e com `limit(100000)` (acima de 100 mil linhas a soma subestima e o teto deixa de valer); `recognize()` registra uso mas não tem teto mensal.
- **Migrations:** `20261007000001_audio_idiomas.sql`, `20261014000001_traducao.sql`, `20261015000001_menu_proprio_traducao_conversa.sql`, `20261016000001_resposta_em_audio.sql`.

#### 2.17 Assistente "Peça para a Naya"
- **Finalidade:** barra de comando (palavras sem IA primeiro; se não entende e `assistant_ai` ligado, IA com ferramentas de leitura e "proposta" de agendar/desmarcar que exige clique em Confirmar).
- **Código:** `assistant.ts`, `assistant-parse.ts`, `assistant-ai.ts` (`toolSpecs`, `applyAction`, `runAssistantAI`), `assistant-actions.ts`, `components/command-bar.tsx`.
- **Estado: IMPL.** Testes: `assistente.test.ts`, `previsao-celular.test.ts`, `pending-actions.test.ts` (indiretos). Sem teste de `askAssistant`/`confirmAssistantAction` com permissão.
- **Tenant/permissão:** consultas pela sessão (RLS). Pontos de atenção: (1) no modo `painel`, `toolSpecs(ctx, "painel", pending)` não filtra as ferramentas por `perm` (só o MCP filtra por `can(t.perm)`), então um membro usa `resumo`, `faltas` etc. mesmo sem a permissão do módulo; o limite fica por conta do RLS "ver" (`can_access`), que é largo (HIPÓTESE de vazamento entre perfis, não entre empresas); (2) `confirmAssistantAction(slug, action)` recebe o objeto `PendingAction` do navegador (`contactId`, `startsAt`, `durationMin`...); `applyAction` revalida contato/serviço/profissional no `client_id` e o insert depende de RLS de `appointments` (`agenda`), então o risco é só o de a pessoa fazer algo que já poderia fazer direto.

#### 2.18 MCP (Naya via Claude/ChatGPT)
- **Finalidade:** conector JSON-RPC (initialize, tools/list, tools/call) para IA externa consultar agenda, contatos, Cérebro e propor agendar/desmarcar.
- **Código:** `api/mcp/[token]/route.ts`, `mcp-auth.ts`, `assistant-ai.ts:toolSpecs`, `pending-actions.ts`, `conectores/{page,actions}.ts`, `components/mcp-connect.tsx`, `configuracoes/conectores/page.tsx`; SQL `mcp_tokens`, `pending_actions` + gatilho de transição; `20261012000001_mcp_sugestoes_ia.sql`, `20261029000001_pending_actions.sql`.
- **Estado: PARC (piloto restrito).** Só para empresa `demo=true` (F23-B, `mcp-auth.ts:authorize`); tokens de empresa real param. Escrita nunca executa direto: grava `pending_actions` (expira em 15 min) e uma pessoa com `agenda` confirma na Agenda (`decidePendingAction`, claim atômico, RLS reconferido na hora, status `pendente -> aprovada/recusada -> executada/falhou` garantido por trigger).
- **Limitações (F23/F42):** URL secreta, sem OAuth, sem expiração, sem limite de taxa (A8); GET/DELETE devolvem 405 (sem SSE); aceita lotes de até 20 mensagens; `authorize` usa o cliente admin como `supabase` das ferramentas, ou seja, o isolamento do MCP depende dos filtros `client_id` escritos em cada ferramenta (F23-C: "isolamento por client_id conferido em todas as consultas", auditoria manual de 09/10); se uma ferramenta futura esquecer o filtro, não há RLS como segunda barreira. Se `applyAction` for chamado direto com o cliente admin, nenhum RLS; hoje no MCP só `createPendingAction` roda.
- **Testes:** `f23b-mcp-so-demo.test.ts` (unit), `pending-actions.test.ts` (unit e integração); `isolamento.test.ts` cobre `mcp_tokens` (linhas 154-160). Sem teste de ponta a ponta do route handler `POST /api/mcp/[token]`.
- **Toca:** Agenda (pedidos de agendamento/desmarcação aparecem em "Pedidos da IA" na Agenda: `agenda/page.tsx:117,181`).

#### 2.19 Chat da equipe
- **Finalidade:** conversa interna entre colaboradores: grupo Geral, um grupo por setor, grupos criados por quem tem `equipe`; não lidos; apagar mensagem (autor ou `equipe`).
- **Código:** `equipe/{page,actions}.ts`, `components/team-chat.tsx` (Supabase Realtime + refresh a cada 20 s), `team-chat-menu.tsx`; SQL `20261005000001_chat_equipe.sql` (`can_see_room`, trigger `team_messages_author` força `user_id`/`author_name` da sessão), `20261030000001_apagar_mensagem_equipe.sql`; menu aparece em Conversas.
- **Estado: IMPL.** Testes só em nível de banco (`isolamento`, `rls-visibilidade`, `travas`, `f03-privilegios-funcoes`); nenhum teste de unidade das actions nem do componente.
- **Tenant:** RLS. Observação (HIPÓTESE, só se um usuário pertencer a duas empresas): `team_messages.client_id` vem da action (empresa do slug) e `room_id` do navegador; a policy `escrever` verifica só `can_see_room(room_id)`, sem exigir `client_id` igual ao da sala; não há FK composta. Impacto: linha com `client_id` divergente da sala.

#### 2.20 Alertas e notificações
- **Central de avisos (sino):** `lib/alerts.ts` + RPC `alerts()` (`20261022000001_aprovacao_agendamento.sql`), `components/alerts-bell.tsx`, `alerts-slot.tsx`; itens: não recebidas, WhatsApp QR desconectado, esperando resposta, notas baixas, agendamentos esperando aprovação, sem confirmação de amanhã, tarefas da equipe, perguntas sem resposta do Cérebro, prêmios, teto de IA em 80%. Cada item é filtrado pela permissão (`can(p)`).
- **Resumo diário por e-mail:** `daily-summary*.ts`, `cron/resumo-diario` (fora da caixa de entrada). `notification_targets` (RLS: o próprio usuário ou `equipe`).
- **A4 (COMPROVADO):** a tela `configuracoes/resumo/page.tsx:52` promete "Avisos urgentes: cliente pedindo atendente humano ou nota baixa na pesquisa" para endereços com `urgent=true`; não há emissor: `sendEmail(` só é chamado em `daily-summary-sender.ts`, `email-marketing.ts`, `email.ts`, `questionnaire-send.ts`, `questionarios/actions.ts`, e nada lê `urgent`. Handoff de conversa (`core.ts:451-464`) não envia e-mail.
- **Estado:** sino IMPL; avisos urgentes por e-mail = PLAN (tela sem backend). Sem push/WhatsApp ao dono. Testes de alerta: `metricas.test.ts` (banco), `f47-aviso-gateway.test.ts`, `f10-aviso-entradas-abandonadas.test.ts`.

#### 2.21 Pending actions (aprovação humana de ações da IA)
- **Estado: IMPL** (ver 2.18). `src/lib/pending-actions.ts`, tabela com RLS `agenda` (select e update), trigger de transição no banco, `confirmPendingAction`/`rejectPendingAction` com `formContext(form, "agenda")`. Testes unit+integração `pending-actions.test.ts`.
- **Lacuna menor:** se `applyAction` lançar exceção após o claim (status `aprovada`), o pedido pode ficar `aprovada` sem virar `executada/falhou` (HIPÓTESE; não há try/catch em `decidePendingAction`).

---

### 3. Verificação de tenant e permissão por entrada

| Entrada | Origem de client_id | Permissão | Segunda barreira (RLS) | Veredito |
|---|---|---|---|---|
| Webhook WhatsApp oficial | `channels.external_id` (Phone Number ID) + ativo + conectado | assinatura HMAC do app | RLS não se aplica (admin) mas toda escrita filtra por `channel.client_id` | OK |
| Webhook Instagram | `channels.external_id` (entry.id) | HMAC | idem | OK |
| Webhook Gateway | `gateway_instances` -> `channels` (client_id conferido) | segredo por canal, 401 uniforme | idem | OK |
| `/api/gateway/[id]/{qr,status}` | canal lido por RLS da sessão | `configuracoes` | RLS em `channels` | OK |
| Instagram connect/callback | sessão (+`state` assinado) | `configuracoes` | secrets só servidor | OK |
| MCP | `mcp_tokens` | `conectores` + `demo=true` + perfil | NENHUMA (cliente admin; filtros manuais por ferramenta) | Atenção |
| Cron `mensagem-ia`, `automations` | linha da tarefa | `CRON_SECRET` | idem webhooks | OK |
| `replyAsStaff` | slug -> RLS | NENHUMA explícita | escrita barrada por RLS, mas envio ocorre via admin | **A1** |
| `sendStaffAudio` | slug -> RLS | nenhuma explícita | `storage` RLS e insert barram | OK na prática |
| `assumeConversation`, `returnToAi`, `closeConversation`, `addNote`, `markConversationUnread` | slug -> RLS + `.eq("client_id")` | por RLS (`conversas`) | sim | OK (update de 0 linhas é silencioso em várias; só `unread` avisa) |
| `setConversationTags` | contato por `client_id` | RPC exige `conversas` ou `clientes` | sim | OK |
| `translateConversation` | slug | nenhuma | leitura RLS | baixo (gasta cota Azure) |
| `markHandled` (não recebidas) | slug | `conversas` | tabela só servidor | OK |
| Chat da equipe (actions) | slug | RLS `can_see_room`/`equipe` | sim | OK (ver observação da FK) |
| `askAssistant` / `confirmAssistantAction` | slug | nenhuma explícita; ferramentas do painel sem filtro por permissão | RLS | Atenção (perfis) |
| Cérebro (edição) | slug | `has_perm(cerebro)` | sim | OK |
| `simulateReply/simulateAudio` | slug | qualquer membro | RLS; caminho de áudio restrito a `${client.id}/simulador/` | OK/baixo |
| `runBrainExam` | slug | `cerebro` | `brain_exams` select `can_access` | OK |
| `saveAi`, canais (connect/disconnect), presença | slug | `configuracoes` (`context`) | sim | OK |
| `createMcpToken`/`revokeMcpToken` | slug / id do formulário | criar: `conectores`+demo; revogar: só RLS (`mcp_tokens` update próprio do dono) | sim (policy "revogar conexões"; `isolamento.test.ts` 154-160) | OK |

Testes de isolamento entre empresas: `tests/integration/isolamento.test.ts` enumera TODAS as tabelas do catálogo (`tables`, linha 34) e exige que A não leia nem altere B; listas `SERVER_ONLY` (`secrets`, `inbound_failures`) e `RESTRICTED` (`gateway_instances`, `ai_usage`, `ai_settings`, `crm_tasks`, `notification_targets`...). `rls-visibilidade.test.ts` e `.json` fixam a matriz de visibilidade (garante que o "RLS barato" não mudou o comportamento). `f03-privilegios-funcoes.test.ts` cobre revokes de funções security definer. Lacuna: nenhum teste exercita as server actions com um perfil SEM a permissão (ex.: recepção tentando `replyAsStaff`).

---

### 4. Integrações externas

| Integração | Uso | Estado | Evidência |
|---|---|---|---|
| Meta WhatsApp Cloud API v25 | canal oficial | PARC (não validada em real) | `whatsapp.ts` GRAPH `v25.0`; FALTA F14 |
| Meta Instagram API | canal Instagram | PARC (não validada) | FALTA F41 |
| Evolution API 2.3.7 (fixada por digest) | gateway QR | PARC (ensaio ok) | FALTA F44/F47/F48; `infra/gateway/` |
| OpenAI / Anthropic / Google (AI SDK) | IA do atendimento, assistente, relatório, resumo, memória, entrevista | IMPL, uso real único no ensaio | `ai.ts` |
| Google Gemini embeddings (`GOOGLE_EMBEDDING_KEY`) | busca por significado | IMPL (chave da plataforma) | `brain-search.ts` |
| Azure Speech (STT/TTS) e Translator | voz e tradução | IMPL com cota global | `speech.ts`, `translate.ts` |
| Resend | e-mail e webhook de bounce | IMPL | `email.ts`, `resend-webhook` |
| Supabase (Postgres/RLS/Storage/pg_cron/pg_net/Vault) | tudo | IMPL | migrations |
| Vercel (`after()`, região gru1) | webhooks assíncronos | IMPL | `vercel.json` |

---

### 5. Pontos de contato com outros módulos

| Módulo | Onde o Atendimento toca |
|---|---|
| Agenda | `bookingChat`/`rescheduleChat`/`confirmacao-chat` dentro de `processInbound`; gatilhos de lembrete/confirmação/encerramento/follow-up em `messages` e `conversations`; MCP e assistente propõem `agendar/desmarcar` via `pending_actions` (confirmação com perm `agenda`); alerta de aprovação |
| CRM/Contatos | `resolveContact` (identidade única), tags, pipeline, temperatura, `contact_memory`, opt-out `opted_out_at`, exclusão LGPD preserva conversas (`delete_contact`), foto de perfil |
| NPS/Pesquisas | gatilho `conversations_nps` ao encerrar; `replyAsStaff` com `nps_ref` registra retorno em `nps_responses`/`survey_responses`; `openWhatsappConversation` e `sendReplyViaConversation` (`nps-reply-data.ts`) |
| Campanhas/Radar | `crm_tasks.mensagem_ia` consumida por `mensagem-ia.ts`; Máquinas usam `deliverToChannel` (modo teste aplicável) |
| Relatórios | métricas de conversas calculadas em funções SQL (`metrics.ts` chama RPC) |
| Equipe/Configurações | permissões `conversas`, `cerebro`, `configuracoes`, `conectores`, `equipe`; "Ver como" muda só a apresentação (`view-as-actions.ts`) |

---

### 6. Cobertura de testes (resumo por funcionalidade)

| Funcionalidade | Testes encontrados | Lacuna |
|---|---|---|
| Núcleo `handleInbound` | `entrada-falhas`, `ia-idioma-nucleo`, `presenca-nucleo`, `confirmacao-humano`, `f17-resposta-modo-teste`, `f10-*` | tempo total x `maxDuration` não testado |
| WhatsApp oficial | `whatsapp`, `whatsapp-webhook` | sem Meta real |
| Gateway | ~20 arquivos `f44-*`/`f47-*` + 4 de integração | `authorizeGatewayChannel` sem teste direto; `ai_reply` sem UI |
| Instagram | `instagram`, `-webhook`, `-window`, `-connect` | sem Meta real |
| Conversas (actions) | `conversation-unread`, `telegram-encerrado`, `conversa-entregavel` | permissão das actions (A1) |
| Cérebro | `cerebro`, `busca`, `prova`, `entrevista`, `aprender`, `f23a-safe-fetch` | actions de edição |
| Assistente/MCP | `assistente`, `f23b-mcp-so-demo`, `pending-actions` | route handler `/api/mcp`, painel `askAssistant` |
| Chat da equipe | só RLS no banco | actions/componente |
| Alertas | indireto (métricas, F10, F47) | `getAlerts` como unidade; avisos urgentes (não existem) |
| Homologação | `ai-homologation` | integração real inexistente |
| Voz/tradução | `voz`, `traducao`, `ia-idioma-voz` | cota global/limite de 100 mil linhas |
| Fila mensagem_ia | unit + integration | janela de 24 h |

---

### 7. Referências a docs/FALTA.md (linhas relacionadas)

| ID (linha) | Tema | Estado no doc | Observação desta auditoria |
|---|---|---|---|
| F05 (11), F05b (12) | modelos aprovados Meta / fora da janela de 24 h | aberto / parcial | consistente com `whatsapp.ts` (sem HSM) |
| F10 (16) | nunca perder mensagem | parcial | entradas, resposta da IA e Máquinas feitas; `mensagem-ia`, `nps-reply-data`, questionários, e-mail individual FORA do escopo (confere com `mensagem-ia.ts`, que falha sem nova tentativa) |
| F12 (17), F44 (40), F50 (53) | gateway / presença / transacional | concluído / parcial | confere |
| F13 (18) | IA generativa nunca usada | aberto | F44 linha 40 registra um teste com IA real em 06/10: texto desatualizado |
| F14 (19) | WhatsApp real do piloto | aberto | confere |
| F17 (26) | resposta da IA segue regras de `deliverToChannel` | feito | superado pela decisão de 11/10 (`reactive`, `core.ts:176`) |
| F23 (30), F42 (51) | MCP: demo, naya_staff, OAuth, DMARC | parcial | confere; falta expiração e limite de taxa |
| F29 (36) | homologação de IA | parcial | confere (A6) |
| F41 (50) | Instagram/Messenger | parcial | confere; Messenger não existe |
| F46 (42), F47 (43), F48 (44) | jurídico/gateway | aberto | A3 (aceite) cai aqui |
| F49 (45) | Telegram | feito | confere |
| F51 (46) | confirmação com opções | parcial | passo 1 em `core.ts:323-352`; botões interativos (passo 2) ausentes: `capabilities.buttons = false` nos 3 adaptadores |
| F20/F21/F22 (27-29) | Resend, cota, cost_owner | feitos | fora de escopo |

---

### 8. Hipóteses a validar (não comprovadas por execução)

1. A1: simular com perfil sem `conversas` a chamada direta de `replyAsStaff` e verificar se a mensagem sai ao cliente e fica sem registro.
2. A5: no canal QR, responder pelo celular e ver se a próxima mensagem do cliente recebe resposta da IA mesmo assim.
3. Estouro de `maxDuration = 60` quando a IA e o plano B demoram (nunca medido).
4. Soma de `speech_usage`/`translation_usage` acima de 100 mil linhas subcontando o teto.
5. `pending_actions` presa em `aprovada` se `applyAction` lançar exceção.
6. PII em `brain_pending` (pergunta crua do cliente) visível a quem tem `cerebro`.
7. Efeito real de `RATE_LIMIT_PER_MINUTE = 6` contando a mensagem atual (descarta silenciosamente a 7ª).
8. Assistente do painel acessível por perfis sem a permissão do módulo (depende da policy "ver" larga).

## Anexo B: Agenda, Confirmação/Lembretes, NPS, Pesquisas, Questionários, Indicações


Repositório: `/Users/home/naya-indice` (somente leitura; nada executado contra banco ou rede; testes NÃO foram rodados, apenas lidos).
Legenda: **[C]** = comprovado no código (caminho:função); **[H]** = hipótese/inferência (não executada).
Estado: implementado / parcial / planejado / descontinuado.

---

### 0. Resumo executivo

1. A Agenda (`appointments`, `professionals`, `offerings`) é um núcleo compartilhado: **7 triggers em `appointments`** alimentam histórico, lembrete, confirmação, detecção de falta, NPS, indicações e Máquinas personalizadas. Desligar "só a Agenda" não é possível sem mexer em banco (ver seção 4). [C]
2. A IA que fala com o cliente **não consulta a agenda via LLM**. Quem oferece horários reais é um fluxo por regras (sem IA): `booking-chat.ts` / `reschedule-chat.ts`, chamado de `core.ts`. O LLM só recebe o link `/agendar/<slug>` e a instrução "não confirme agendamentos você mesmo" (`ai-prompt.ts:61`). [C]
3. Todo o disparo automático (lembrete 1h, confirmação 24h, falta, NPS, encerramento, Máquinas) roda no **mesmo worker** `POST /api/cron/automations` (pg_cron a cada 5 min), que também processa e-mail marketing, reprocesso de entradas e saúde do gateway. Resumo diário é outro job (`/api/cron/resumo-diario`, de hora em hora). Não há `crons` no `vercel.json`. [C]
4. Lacunas principais: (a) WhatsApp oficial fora da janela de 24h não envia lembrete/confirmação (modelos Meta não submetidos, F05); (b) a mensagem "assim que a equipe confirmar, te aviso por aqui" **não tem implementação** de aviso na aprovação/recusa; (c) página pública de agendamento sem verificação de telefone nem limite por IP; (d) `booking-chat`/`reschedule-chat` e as actions públicas não têm teste de integração com banco; (e) agendamento online ligado exige profissional cadastrado (sem profissional, nenhum horário aparece).
5. Isolamento entre empresas está bem coberto no banco (RLS em toda tabela + chaves compostas `(client_id, id)` via `add_tenant_keys()` + teste genérico `tests/integration/isolamento.test.ts`). As rotas públicas resolvem o tenant por slug (agendar) ou por token de 256 bits (pesquisa, questionário, portal de indicação) e usam a chave de serviço, sempre filtrando por `client_id` derivado do registro achado.

---

### 1. Inventário por funcionalidade

#### 1.1 Agenda interna (painel)
| Item | Detalhe |
|---|---|
| Finalidade | Ver/criar/remarcar/desmarcar/aprovar/registrar presença e falta; visões dia/semana/grade/mês/profissionais; "Agenda pronta?"; fila de pedidos da IA (MCP). |
| Páginas/componentes | `src/app/c/[slug]/agenda/page.tsx` (523 linhas), `components/slot-picker.tsx`, `agenda-horarios.tsx`, `agenda-readiness.tsx`, `contact-search-field.tsx`, `nps-badge.tsx`; lib `agenda-ui.ts`, `agenda-readiness.ts`, `day-availability.ts`, `schedule-rules.ts`. |
| Actions | `src/app/c/[slug]/actions.ts`: `createAppointment`, `changeAppointment` (usa RPC `change_appointment`), `availableSlots`, `dayAvailabilityAction`, `confirmPendingAction`/`rejectPendingAction` (via `decidePendingAction`). |
| SQL/migrations | `20260927000001_base.sql` (appointments com `exclude using gist (professional_id, tstzrange)` onde status<>cancelado e professional_id não nulo), `20260928000002_agenda_nps.sql` (`appointment_history`, trigger `appointments_track`, `change_appointment`, `free_professionals`, preço/cancel_reason), `20261022000001_aprovacao_agendamento.sql` (status `pendente`, `booking_needs_approval`, `alerts()`), `20261023000001_pipeline_manual_aprovacao_cpf.sql` (histórico "aprovado"), `20261115000001_indices_de_desempenho.sql`. |
| Jobs | Nenhum próprio (os triggers criam tarefas para o worker, ver 1.7 a 1.9). |
| Integrações externas | Nenhuma. Google Agenda descartada: `professionals.calendar_id` e `appointments.google_event_id` existem no schema mas **nenhum código os usa** (grep em `src`: zero). [C] |
| Estado | **Implementado.** Evidência: `agenda/page.tsx`, `actions.ts:createAppointment/changeAppointment`; marcado `[x] Agenda` em `docs/FALTA.md` ("Feito"). |
| Limitações | Fuso fixo `-03:00` em `booking.ts:spIso`, `actions.ts:SP`, `assistant-ai.ts:spIso` (a empresa tem `clients.timezone`, usado só nas automações) [C]. Profissional sem horário próprio, pausas ou folgas: só vale o horário da empresa [C: tabela `professionals` = name, role, calendar_id, active]. Agendamento da equipe sem profissional não é travado contra sobreposição (a exclusão exige `professional_id` não nulo) [C]. `pendente` nunca expira: nenhum job/limpeza encontrado, o horário fica travado até alguém decidir [C: ausência em migrations/src]. `booked` das métricas conta `status <> 'cancelado'`, então inclui `pendente` [C: `20260927000002_metricas.sql:16`]. `booking_holds` expirados não são apagados por job (só ignorados nas leituras) [C]. |
| Tenant/permissão | Página: `getClientBySlug(slug)` + `hasPerm(perms,"agenda")` senão `NoAccess`; consultas com a sessão do usuário (RLS). Actions: `formContext(form,"agenda")` resolve a empresa pelo slug **na sessão** (RLS em `clients`) e confere `rpc has_perm`; `client_id` nunca vem do formulário. `change_appointment` é `SECURITY INVOKER` (RLS vale). `contact_id`/`professional_id`/`offering_id` vindos do form são barrados por chave composta no banco. RLS `appointments`: ver = `can_access`, alterar = `has_perm('agenda')`. Teste: `tests/unit/agenda-isolamento-formulario.test.ts`. [C] |

#### 1.2 Profissionais e serviços (cadastros)
| Item | Detalhe |
|---|---|
| Finalidade | Cadastro de quem atende e do que é vendido/agendado; vínculo serviço x profissional (sem vínculo = qualquer um faz). |
| Páginas | `c/[slug]/configuracoes/cadastros/page.tsx` |
| Actions | `configuracoes/actions.ts`: `saveOffering`, `saveProfessional` (apaga e reinsere `professional_offerings`, sem transação) |
| Tabelas | `professionals`, `offerings`, `professional_offerings` (base.sql). RLS: perm **`catalogo`**. |
| Compartilhamento | `offerings`/`professionals` alimentam: Cérebro (`brain-data.ts:17-58`, chunks "Equipe" e serviços), resposta com preço (`reply-data.ts`, `reply.ts:prices`), interesses do cadastro de lead (`core.ts: interestsIn`), Criador de Artes/Legendas (`campanhas/*`), indicações (recompensa por serviço), relatórios (`report_professionals`, `report_offerings`), NPS por profissional, onboarding (`onboarding.ts:27-28`). [C] |
| Estado | **Implementado.** |
| Limitações | **Descompasso de permissão** [C]: a action exige `configuracoes` (`context()` em `configuracoes/actions.ts:31-39`), mas a RLS das tabelas exige `catalogo`. Perfil com `configuracoes` sem `catalogo` recebe "Não foi possível salvar" (falha silenciosa de UX, não vazamento). Excluir/inativar profissional: `appointments.professional_id` é `on delete set null`; o travamento por exclusão deixa de proteger esses horários. |

#### 1.3 Horários por dia, feriados, datas especiais
| Item | Detalhe |
|---|---|
| Finalidade | Funcionamento por dia da semana + janela de agendamento + datas fechadas/horário especial; sugestão de feriados nacionais. |
| Código | `lib/schedule-rules.ts` (`ruleFor`, `nationalHolidays`, `parseWeeklyForm`, `parseExceptionForm`, `outsideRule`), `lib/business-hours.ts` (`loadBusinessHours` para automações, com fallback ao horário único se a leitura falhar), `lib/booking.ts:bookingConfig`. |
| UI/Actions | `configuracoes/atendimento/page.tsx`; `saveService`, `saveWeeklyHours`, `clearWeeklyHours`, `saveException`, `deleteException`, `addNationalHolidays`. |
| SQL | `20261214000001_horarios_por_dia.sql` (`business_hours`, `business_exceptions`, RLS ver=`can_access`, editar=`configuracoes`), `20261214000002_after_hours_por_dia.sql` (relatório "fora do horário"). Resumo mantido em `client_settings.booking_days/open/close`. |
| Estado | **Implementado** (aditivo: sem linhas, vale o horário único antigo). |
| Limitações | Só feriados nacionais (Páscoa por Meeus); estaduais/municipais manuais. [C] Ponto de atenção [H]: `saveService` regrava `booking_days/open/close` em `client_settings` a cada salvar do formulário "Atendimento", enquanto `saveWeeklyHours` grava o resumo derivado; conferir se o formulário reenvia valores coerentes com o resumo. |
| Testes | `tests/unit/schedule-rules.test.ts`, `booking-horarios-dia.test.ts`, `horario-por-dia-automacoes.test.ts`, `tests/integration/horarios-por-dia.test.ts`, `relatorio-fora-do-horario.test.ts`. |

#### 1.4 Página pública de agendamento `/agendar/[slug]` e `/agendar/[slug]/confirmado/[id]`
| Item | Detalhe |
|---|---|
| Finalidade | Cliente escolhe serviço, profissional, dia, horário; reserva (hold) de 5 min; cria agendamento `online`. |
| Código | `app/agendar/[slug]/page.tsx`, `actions.ts` (`holdSlot`, `bookOnline`), `confirmado/[id]/page.tsx`; `lib/booking.ts` (`bookingConfig`, `openDays`, `daySlots`, `watchingNow`, `demandInfo`). |
| SQL | `booking_holds` (`20261002000001_atendimento_agenda_campanhas.sql:56`; RLS ver=`agenda`; escrita só pelo servidor), `booking_demand()` (`20261024000001_horario_concorrido.sql`, amostra mínima 15 em `booking.ts:MIN_SAMPLE`). |
| Estado | **Implementado**, desligado por padrão (`booking_enabled default false`; `booking_needs_approval default true`). Sinal por Pix: **planejado** (comentários "vem depois"; colunas `deposit_*`/`pix_*` existem em `client_settings`, sem uso na página). [C] |
| Horário concorrido | **Implementado com dado real** (`demandInfo`): só sinaliza com histórico >= 15 agendamentos em 120 dias. "N pessoas escolhendo agora" = contagem de `booking_holds` ativos (real, não inventada). [C] |
| Tenant/anti-vazamento | Tenant = `clients.slug` (público por desenho) lido com `createAdminClient()`; todas as consultas seguintes filtram `client_id = cfg.client.id`. Serviço/profissional/horário recalculados no servidor (`daySlots`), nunca confiados ao form. `confirmado/[id]`: exige uuid, `source='online'`, criado nas últimas 24 h e `clients.slug === slug` (id não serve para espiar outra empresa); expõe só serviço, profissional, horário, nome da empresa. [C] |
| Anti-abuso | Honeypot `site`; consentimento obrigatório `aceite` (grava `consent.channel="agendamento online"`); máx. 3 agendamentos online futuros por contato; trava de horário duplo no banco (`23P01` tratado como "ocupado"). **Sem** limite por IP/captcha/verificação do telefone. [C] |
| Riscos | [H] (a) Qualquer pessoa pode agendar com o telefone de um cliente existente: `resolveContact(..., onStrong:"reutilizar")` reaproveita o cadastro, e lembretes/confirmações iriam ao verdadeiro dono do número. (b) Um atacante com cookies novos pode segurar vários horários por 5 min (um hold por cookie). (c) Em `bookOnline` a leitura do hold usa só `token` + `starts_at`, **sem `client_id`**; o cookie `naya_reserva` tem path `/agendar` e vale para todas as empresas. O insert seguinte falharia pela chave composta `(client_id, professional_id)` [H: assume `add_tenant_keys` ativo em `appointments`], então é defesa em profundidade a reforçar, não vazamento comprovado. (d) Agendamento online não cria conversa: ver 1.7 (lembrete pode falhar com "Contato sem conversa em nenhum canal"). |
| Limitações extras | Sem serviço com profissional ativo, `daySlots` devolve vazio (nenhum horário). Cria `crm_tasks` (kind `contato_equipe`) a cada agendamento online (acopla com Radar/CRM). |

#### 1.5 Agendar/remarcar/cancelar pela conversa (ferramentas de agendamento "da IA")
| Item | Detalhe |
|---|---|
| Finalidade | Cliente diz "limpeza de pele sábado de manhã"; Naya lista horários livres reais e só marca após "sim". Remarcar/cancelar com confirmação. |
| Código | `lib/booking-chat.ts` + `booking-chat-rules.ts` (parseDay/parsePeriod/bestOffering/slots/estado `BookingAsk`), `lib/reschedule-chat.ts` + `reschedule-chat-rules.ts`, chamados em `lib/core.ts` (linhas ~301, 313, 328-342, 423) e `lib/confirmacao-chat.ts`. |
| Natureza | **Sem LLM**: regex e estado guardado em `messages.payload` (`booking`/`reschedule`/`confirmacao`). [C] |
| Entrada | Só roda se `client_settings.booking_enabled` e se o pedido casar a regra "agendar" de `reply.ts:55` com `bookingUrl` ou tópico `como_agendar` (senão `booking()` devolve null e cai em IA/equipe). Exige nome/telefone antes (`needsLeadFor`). [C] |
| Estado | **Implementado**; testes só das regras puras (`agendar-conversa.test.ts`, `remarcar-cancelar.test.ts`). `bookingChat()`/`rescheduleChat()` (parte com banco) **sem teste direto** (grep `bookingChat`/`rescheduleChat` em tests: 0). [C] |
| Tenant | `client_id`, `contact_id`, `conversation_id` vêm da mensagem recebida (webhook, adaptador de canal), nunca do texto do usuário. Cancelar/mover: `.eq("client_id").eq("contact_id")` no UPDATE. Insert usa a chave de serviço; trava de duplicidade é a do banco. [C] |
| Limitações | Remarcação vira `pendente` se a empresa exige aprovação (`reschedule-chat.ts:moveAppointment`). `cancel_notice_hours` existe em `client_settings` mas **não foi encontrado uso** na regra de cancelar pela conversa (só o texto da política vai na resposta) [H: grep restrito a `reschedule-chat*`]. Linguagem só pt (`gates = detectLanguage(said)==="pt"`). |

#### 1.6 Ferramentas de agenda da IA interna (painel "Peça para a Naya" e conector MCP)
| Item | Detalhe |
|---|---|
| Código | `lib/assistant.ts`, `assistant-ai.ts` (`toolSpecs`: `ver_agenda`, `ver_livres`, `faltas`, `servicos_e_equipe`, `agendar`/`propor_agendamento`, `desmarcar`/`propor_desmarcacao`), `lib/pending-actions.ts`, `lib/mcp-auth.ts`, `app/api/mcp/[token]/route.ts`. |
| Regra de segurança | IA **nunca** escreve direto (achado IA-01): no MCP grava `pending_actions` (TTL 15 min) e só executa quando alguém com perm `agenda` confirma na Agenda (`decidePendingAction` re-confere empresa e permissão). Painel: ação fica na tela até o Confirmar. [C] |
| SQL | `20261029000001_pending_actions.sql` (trigger de transição; `decided_by` vem de `auth.uid()`). |
| Tenant/permissão | MCP: token secreto por pessoa → `mcp_tokens` → `members/roles` (precisa perm `conectores`; cada ferramenta tem `perm`); `applyAction` reconfere contato/serviço/profissional com `.eq("client_id")`. `f23b-mcp-so-demo.test.ts` existe (MCP restrito a empresas demo, F23). [C] |
| Estado | **Implementado.** Testes: `pending-actions.test.ts` (unit e integração). |

#### 1.7 Confirmação de presença (24h antes)
| Item | Detalhe |
|---|---|
| Finalidade | Pergunta "você confirma?" 24h antes; respostas "sim"/1 confirma, 2 reagenda, 3/"não vou" cancela (com confirmação). Também "Confirmo" curto com conversa em atendimento humano. |
| Código | `automations.ts:processMessage` (kind `confirmacao`), `confirmacao-chat.ts` (`confirmAppointment` com UPDATE condicional `status='marcado'`; `confirmWhileHuman`), `confirmacao-chat-rules.ts`, `confirmacao-config.ts`, UI em Configurações > Conversas (`saveConfirmacaoMessage`), `components/confirmacao-message-field.tsx`. |
| SQL | `20261103000001_confirmacao_automatica.sql` (+ `20261104`, `20261123`, `20261125` reescrevem o trigger). Trigger `appointments_confirmacao`: `due_at = starts_at - 24h`, só se ainda no futuro; automação `kind='confirmacao'` `managed` criada por empresa, **`active=false` por padrão** (precisa ser ligada). |
| Job | worker `automations-worker` (pg_cron `*/5`, `20261031000001`), URL migrada para `app.naya.ia.br` em `20261204000001`. |
| Estado | **Implementado e provado em envio real** pelo gateway não oficial (FALTA F12, 12/10/2026). **Parcial no WhatsApp oficial**: fora da janela de 24h marca `fora_da_janela` e não envia (F05 aberto; F05b `[~]`, sem validação real na Meta). |
| Regras relevantes [C] | Reconfere na hora: agendamento ainda marcado/confirmado e futuro; opt-out; silêncio e horário de funcionamento (adia); cliente que respondeu depois pula (exceto lembrete); só o `transactional` pode usar a exceção do modo teste. Canal = conversa entregável mais recente (`conversation-pick.ts`). |
| Limitações | Agendamento feito com menos de 24h não ganha confirmação (só lembrete). Agendamento online (sem conversa) → `fail("Contato sem conversa em nenhum canal.")` [C: `automations.ts` ~linha 560]. |
| Tenant | Worker usa chave de serviço, mas toda leitura/escrita leva `client_id = run.client_id`; `claim_automation_runs` é `SECURITY DEFINER` e só `service_role` executa (`revoke` de public/anon/authenticated). |

#### 1.8 Lembrete (1h antes)
| Item | Detalhe |
|---|---|
| Código/SQL | `automations.ts:processMessage` (kind `lembrete`), `20261102000001_lembrete_automatico.sql`, `20261213000003_lembrete_1h.sql` (2h para 1h via `pg_get_functiondef` + replace), `20261123000001` (só linha `managed`). Texto em `automations.steps`. |
| Estado | **Implementado e provado em envio real (gateway)**; mesmas limitações de janela 24h do oficial. Padrão `active=false` por empresa nova (a empresa de teste está ativa). |
| Decisão do dono (FALTA, 15/10) | Respeita silêncio **e** expediente; sem horário permitido antes do início, fica `pulado` ("agendamento logo na abertura fica sem lembrete"). |
| Limitação | Tarefas antigas permanecem com 2h até remarcar (`20261213000003` comentário). |

#### 1.9 Detecção de falta / comparecimento
| Item | Detalhe |
|---|---|
| Código/SQL | `automations.ts:processFaltaDeteccao`, `20261101000001_deteccao_de_falta.sql` (automação de sistema `falta_deteccao`, **ativa por padrão e não editável**). Tarefa em `ends_at + 30 min`; UPDATE condicional para `faltou` só de `marcado/confirmado` com `ends_at <= now`. Reengajamento (kind `falta`) opcional e só se a falta tiver menos de 7 dias. |
| Comparecimento | **Manual**: botão na Agenda (`changeAppointment` status `compareceu`). Não há check-in automático nem integração de catraca/ERP [C]. |
| Estado | **Implementado** (`tests/unit|integration/falta-deteccao.test.ts`). Ressalva do FALTA: detecção ainda não conferida em produção real para A/B (modo teste). |
| Efeito colateral | Marca `faltou` em tudo que ficou `marcado/confirmado` e a equipe não marcou como `compareceu`: números de comparecimento/faltas dependem de a equipe marcar presença. [C] |

#### 1.10 Encerramento automático de conversa
Atendimento, mas liga com NPS. `20261104000001_encerramento_automatico.sql` (triggers `messages_encerramento`, `conversations_encerramento`), `automations.ts:processEncerramentoAviso/Fechar`: aviso após 20 min sem resposta do cliente, fecha 15 min depois, só em conversa `status='ia'`. **Não olha agenda** (fecha mesmo com agendamento futuro). `active=false` por padrão. Estado: implementado (`encerramento.test.ts`). O fechamento dispara o NPS (1.12). [C]

#### 1.11 Resumo diário por e-mail (`/api/cron/resumo-diario`)
| Item | Detalhe |
|---|---|
| Código | `app/api/cron/resumo-diario/route.ts` (Bearer `CRON_SECRET`, `timingSafeEqual`), `lib/daily-summary-sender.ts` (`processDueDailySummaries`, `processDailySummaryFor`), `daily-summary.ts`, `daily-summary-email.ts`, `daily-summary-rules.ts`. |
| SQL/Job | `20261108000001_resumo_diario.sql` (`daily_summary_log`, `claim_daily_summary` só service_role, job `resumo-diario-worker` `0 * * * *`); colunas `retryable/attempts` adicionadas em migração posterior (F10). |
| Conteúdo | Métricas de **ontem** (`panelSummary`: conversas, agendamentos criados `booked`, contatos novos, % só IA), `waiting_reply`, `talk_today` (inclui motivo `confirmar` vindo de agendamentos). |
| Estado | **Implementado.** Pula empresas `demo=true` (por isso parado na empresa de teste, FALTA F01). Idempotência por (empresa, dia no fuso da empresa), chave de idempotência no Resend, retry só para erro temporário (teto 3). Destinatários: `notification_targets` (`kind='email'`, `daily_summary=true`, default true). |
| Observação | "Ata de reunião" (`20261028000001_atas_de_reuniao.sql`, `meeting-minutes*`) é outro módulo, não é este. |
| Dependência de Agenda | O e-mail mostra "Agendamentos" (`booked`) e `talk_today` lê `appointments`. Sem agenda, o número vira 0 mas o e-mail continua saindo. |

#### 1.12 NPS / Satisfação (tradicional, por convite)
| Item | Detalhe |
|---|---|
| Finalidade | Nota 0-10 + pontos de contato + comentário; pede avaliação no Google (nota >= `review_min_score`); equipe responde pelo canal. |
| Páginas | `c/[slug]/nps/page.tsx` (visão geral), `nps/respostas/page.tsx`, `respostas/[id]`, `respostas/avaliacao/[id]`, `nps-tradicional.tsx`; pública `app/pesquisa/[token]/page.tsx` + `actions.ts:submitSurvey`. |
| Actions | `c/[slug]/actions.ts:createNpsInvite`, `replyNps`; `nps/respostas/actions.ts`; lib `nps.ts`, `nps-reply-data.ts`, `components/nps-reply.tsx`. |
| SQL | `20260927000001_base.sql` (`nps_responses`), `20260928000002` (`nps_report`, profissional/agendamento, Google), `20261008000001_nps_pontos_ia_equipe.sql` (`nps_touchpoints`, `nps_answers`, `nps_invites` token), `20261105000001_nps_automatico.sql` (triggers `conversations_nps`, `appointments_nps`; automação `nps`), `20261112/20261113` (relatório por período, RLS barata), `20261207000001_convite_janela_concorrencia.sql` (trigger `invite_window_guard`: 1 pesquisa por contato a cada 30 dias, no banco). |
| Job | Mesmo worker: `automations.ts:processNps` (cria `nps_invites` e envia link pela conversa encerrada; opcionalmente uma pesquisa personalizada). `active=false` por padrão. |
| Acoplamento com Agenda | (a) `nps_invites.appointment_id/professional_id` pega o último agendamento `compareceu` do contato; (b) NPS automático **não é criado** se o contato tem agendamento `marcado/confirmado` e é recriado quando ele vira `compareceu/faltou/cancelado` (`appointments_nps`); (c) relatório por profissional e `nps_report.sent` contam `automation_runs` com `automations.kind='nps'`. [C] |
| Estado | **Implementado** (FALTA lista NPS como Feito). Texto padrão fala "conversa com a Naya foi encerrada". |
| Tenant | Pública: token 64 hex (256 bits) → `nps_invites` → `client_id` do convite; escrita só em tabelas com o `client_id` do convite; resposta única por claim atômico (`answered_at is null`). Limitação [C]: se o insert de `nps_responses` falhar depois do claim, o convite fica "respondido" sem resposta. Painel: `hasPerm(perms,"nps")` por página; RLS `nps_*`: ver/criar convite = `nps` ou `conversas`. `createNpsInvite` **não faz checagem explícita de permissão** (depende da RLS de `nps_invites`) [C]. |
| Testes | `tests/unit|integration/nps.test.ts`, `nps-resposta-canais.test.ts`, `nps-whatsapp-conversa.test.ts`, `invite-window.test.ts`, `convite-janela.test.ts`. Sem teste direto de `submitSurvey` (pública). |

#### 1.13 Pesquisas personalizadas, poster PDF, exportação, página pública `/p/[token]`
| Item | Detalhe |
|---|---|
| Páginas | `c/[slug]/nps/pesquisas/` (lista, `[id]/editar`, `[id]/resultados`, `[id]/compartilhar`); rotas `[id]/exportar/route.ts` (CSV), `[id]/poster/route.tsx` (imagem), `[id]/poster/pdf/route.ts`; pública `app/p/[token]/page.tsx` + `actions.ts:submitSurveyResponse`. |
| SQL | `20261109000001_pesquisas.sql` (`surveys`, `survey_questions`, `survey_invites`, `survey_responses`, `survey_answers`; RLS escrita `nps`), `20261111`, `20261116`, `20261120` (respostas), `20261124000001_automacoes_pesquisa.sql` (`automations.survey_id`). |
| Estado | **Implementado** (FALTA: Pesquisas Feito). Modos `identificada` (convite por contato, 1 resposta) e `anonima` (link único geral). |
| Tenant/permissão | Painel: `context()` com `has_perm nps`; toda escrita `.eq("client_id", client.id)`; poster/PDF: `has_perm nps`; exportação: `exportGate(slug,"nps")` (nps + `exportar_dados`) e `survey` conferida por `client_id`. Pública: token (64 hex) → convite ou `surveys.token` anônima; `client_id` vem da pesquisa. [C] |
| Limitações | Anônima: anti-duplicidade só por cookie `naya_pesquisa` (24 h, path `/p`), contornável; limites reais só `max_responses`/`expires_at`. [C] Exportação das respostas lê `survey_answers` por ids da própria pesquisa. Sem teste direto de `submitSurveyResponse`. |

#### 1.14 Questionários (`/c/[slug]/questionarios`, `/q/[token]`)
| Item | Detalhe |
|---|---|
| Finalidade | Coleta estruturada (PAR-Q, anamnese, termos) por link individual de uso único; pode conter dados de saúde. |
| Código | `c/[slug]/questionarios/*` (`actions.ts`: `createQuestionnaire`, `saveQuestionnaire`, `setQuestionnaireStatus`, `generatePendencies`, `sendQuestionnaireAction`, `listContactsForPicker`), `app/q/[token]/{page,actions}.ts`, `lib/questionnaire-rules.ts`, `questionnaire-send.ts`, `questionnaire-sender.ts`. `c/[slug]/cerebro/questionario` é outro assunto (questionário de onboarding do Cérebro). |
| SQL | `20261202000001_questionarios.sql` (6 tabelas; versões congeladas; aceite separado com IP, UA e hash), funções `create_required_pendencies`, `contact_has_protected_history`. |
| Estado | **Implementado.** Cobranças automáticas "ficam para as Máquinas" (**planejado**). |
| Tenant/permissão | Painel: `questionarios` (modelos/envio) e `questionarios_respostas` (ler respostas) separadas; RLS no banco. Pública: token 64 hex → atribuição → `client_id` do questionário; uso único (claim), honeypot `website`, limite anti-enxurrada por questionário (10 min), versão conferida. Nada vai para Cérebro/IA (`questionarios-isolamento-ia.test.ts`). |
| Independência da Agenda | **Nenhuma** dependência de `appointments`. Depende de `contacts`, `deliverToChannel` (WhatsApp), Resend (e-mail). |
| Atenção [H] | O comentário diz que respostas são imutáveis no banco, mas `submitQuestionnaire:undo()` apaga a resposta em caso de falha parcial; conferir se a regra de imutabilidade do banco impede esse DELETE (o teste `questionario-publico.test.ts` pode cobrir). |

#### 1.15 Indicações (`campanhas/indicacoes`, `/indicacao/[code]`, `/minhas-indicacoes/[token]`)
| Item | Detalhe |
|---|---|
| Finalidade | Programa de indicação: link do indicador, cadastro do amigo, recompensa liberada quando o indicado agenda/comparece. |
| Código | `c/[slug]/campanhas/indicacoes/*` (actions: `saveProgram`, `toggleProgram`, `addReferrers`, `inviteReferrers`, `registerReferral`, `setRewardStatus`, `toggleReferrer`, `updateReferrerCode`), `app/indicacao/[code]/{page,actions}.ts:joinReferral`, `app/minhas-indicacoes/[token]/page.tsx`, `lib/referrals.ts`. |
| SQL | `20261001000001_campanhas.sql` (`referral_programs`, `referrers`, `referrals`, `referral_rewards`, `referral_stats`, `referral_summary`, trigger `appointments_referrals` -> `referrals_on_appointment`). |
| **Acoplamento Agenda** | A progressão `lead -> agendou -> compareceu` e a liberação do prêmio são feitas pelo trigger em `appointments` [C]. `joinReferral` também lê `appointments` para marcar "já era cliente". Sem Agenda, indicações ficam em `lead` e nunca liberam prêmio. |
| Estado | **Implementado**, sem vendas (decisão do produto). Teste unit só de regras (`indicacoes.test.ts`); isolamento via `isolamento.test.ts`/`travas.test.ts`. `joinReferral` sem teste direto. |
| Tenant/permissão | Painel: `has_perm campanhas`. `/indicacao/[code]`: tenant = `referrers.code` (código curto, 30 chars máx., escolhido pela equipe ou gerado com 4 caracteres aleatórios: adivinhável por força bruta [H]); `/minhas-indicacoes/[token]`: `portal_token` de 64 hex; mostra só 1º nome + inicial dos indicados. Anti-abuso: honeypot, consentimento, autoindicação barrada, duplicata. |

#### 1.16 Cadastro lead / e-mail pela conversa
Código: `lib/lead.ts` (`loadLeadSettings`, `saveLead`, `mergeContact`, `askedTimes`), `lead-rules.ts`, `email-request-config.ts`, uso em `core.ts` (~linhas 232-330, 380-398). SQL: `20261020000001_cadastro_lead.sql`, `20261021000001_cadastro_email.sql`, `20261211000001_lead_email_message.sql`. Config: `saveService` (campos `lead_*`), `saveEmailRequestMessage`. Estado: **implementado**. Regras: pede nome (1ª/2ª mensagem/nunca), telefone (sempre/ao agendar/nunca), e-mail (opcional ou obrigatório; modo "cedo e bloqueante" com handoff após N tentativas). **Ligação com Agenda**: `needsLeadFor` exige nome/telefone antes de entrar no fluxo de agendamento (`why==="agendar"`); `interestsIn` usa nomes de `offerings`. Fusão automática de contatos (`merge_contacts_core`) recusa quando há histórico protegido (questionários). Tenant: sempre `db` admin com `.eq("client_id")`, `client_id` do canal. [C]

---

### 2. Matriz de verificação de tenant/permissão (rotas e actions)

| Rota / action | client_id vem de | Permissão | Camada de dados | Obs. |
|---|---|---|---|---|
| `c/[slug]/agenda` (page) | slug + sessão (`getClientBySlug`) | `agenda` (`hasPerm`) | sessão + RLS | [C] |
| `createAppointment`, `changeAppointment` | slug em hidden field, resolvido **pela sessão** (`clients` com RLS) | `has_perm('agenda')` | sessão + RLS; `change_appointment` invoker | [C] |
| `availableSlots`, `dayAvailabilityAction` | slug (argumento) + `getClientBySlug` | `hasPerm agenda` | `bookingConfig` usa **admin**, mas só depois da checagem | [C] |
| `confirmPendingAction`/`rejectPendingAction` | slug -> sessão | `agenda` + RPC | `decidePendingAction` com `.eq("client_id")`, `status='pendente'`, não expirado | [C] |
| `configuracoes/actions.ts` (horários, feriados, serviços, profissionais) | slug -> sessão | `configuracoes` na action; RLS pede `catalogo` para serviços/profissionais | sessão + RLS | descompasso, ver 1.2 |
| `/agendar/[slug]` page, `holdSlot`, `bookOnline` | **slug público** -> admin | nenhuma (pública); honeypot + aceite + limite 3 por contato | chave de serviço, filtros por `cfg.client.id` | sem IP/captcha; leitura de hold sem `client_id` |
| `/agendar/[slug]/confirmado/[id]` | `appointments.id` + slug conferido | nenhuma | admin; 24 h, `source='online'` | [C] |
| `/api/mcp/[token]` | token -> `mcp_tokens.client_id` | perm `conectores` + perm por ferramenta; escrita só pendente | admin + `applyAction` com `.eq("client_id")` | [C] |
| `/api/cron/automations`, `/api/cron/resumo-diario` | n/a (varrem todas as empresas) | Bearer `CRON_SECRET`, `timingSafeEqual`; 401 sem segredo | admin; cada linha usa o `client_id` próprio | [C] |
| `/pesquisa/[token]` | `nps_invites.token` (64 hex) | token = capacidade | admin, escrita com `invite.client_id` | [C] |
| `/p/[token]` | `survey_invites.token` ou `surveys.token` | token (+ `acceptsResponses`) | admin, `survey.client_id` | cookie dedupe fraco |
| `/q/[token]` | `questionnaire_assignments.token` | token + estado + flood limit | admin, `questionnaires.client_id` | [C] |
| `/indicacao/[code]` | `referrers.code` (público) | nenhuma; honeypot + aceite | admin, `ref.client_id` | código curto |
| `/minhas-indicacoes/[token]` | `referrers.portal_token` (64 hex) | token | admin, filtro por `referrer_id` | [C] |
| `nps/pesquisas/*` actions | slug -> sessão | `has_perm nps` | `.eq("client_id")` em todo update | [C] |
| `nps/.../exportar` | slug | `nps` + `exportar_dados` (`exportGate`) | sessão | [C] |
| `nps/.../poster` e `poster/pdf` | slug | `has_perm nps` | sessão | [C] |
| `createNpsInvite` | slug -> `getClientBySlug` + sessão | **sem checagem explícita**; RLS `nps_invites` (`nps` ou `conversas`) | sessão | [C] |
| `questionarios/*` | slug -> sessão | `questionarios` / `questionarios_respostas` | sessão + RLS + funções SQL | [C] |
| `campanhas/indicacoes/*` | slug -> sessão | `campanhas` | sessão + RLS | [C] |

Prova estrutural: `isolamento.test.ts` itera **todas** as tabelas (RLS ligada, dados nas duas empresas, A não lê/altera/cria em B, nenhuma FK cruza empresa). Não comprovei execução; li os testes. Tabelas desta área citadas em testes específicos: `horarios-por-dia`, `pesquisas`, `questionarios`, `resumo-diario`, `pending-actions`, `nps`, `travas`.

---

### 3. Jobs e quem os dispara

| Job (pg_cron) | Migration | Rota | Executa |
|---|---|---|---|
| `automations-worker` `*/5 * * * *` | `20261031000001` (URL ajustada em `20261204000001`) | `POST /api/cron/automations` | `processDueAutomations(20)`: lembrete, confirmação, falta, encerramento, NPS, follow-up, Máquinas personalizadas; + e-mail marketing, `retryParkedInbound`, `checkGatewayConnections`, `observeGatewayBackup`, heartbeat |
| `resumo-diario-worker` `0 * * * *` | `20261108000001` | `POST /api/cron/resumo-diario` | `processDueDailySummaries` |
| `mensagem-ia` | `20261110000001` | `/api/cron/mensagem-ia` | respostas de pesquisas (fora do escopo de Agenda) |
| `limpeza-historico-cron` `15 7 * * *` | `20261213000004` | SQL puro | apaga `cron.job_run_details` > 7 dias |
| (sem job) | n/a | n/a | expirar `pendente`, limpar `booking_holds`, aviso na aprovação |

Segredo: `Authorization: Bearer` lido do Vault (`automations_cron_secret`) e comparado com `CRON_SECRET` da Vercel. [C]
Triggers que **criam as tarefas** em `automation_runs` a partir de `appointments`: `appointments_lembrete`, `appointments_confirmacao`, `appointments_falta_deteccao`, `appointments_nps` (e `conversations_nps`), `appointments_custom_machines`. Outros triggers em `appointments`: `appointments_track` (histórico), `appointments_referrals`.

---

### 4. Dependências cruzadas e o que quebra se a Agenda for desligada

#### 4.1 Quem chama quem
- `core.ts` (pipeline de mensagem recebida) -> `booking-chat`, `reschedule-chat`, `confirmacao-chat`, `lead`. Dados lidos: `appointments`, `offerings`, `professionals`, `business_hours`, `business_exceptions`, `booking_holds`, `client_settings`.
- `automations.ts` (worker) -> `appointments` (lembrete/confirmação/falta/vars `{servico}{profissional}{data}{hora}`), `business-hours.ts`, `deliverToChannel` (core), `conversation-pick`, `survey-rules`, `nps_invites`/`survey_invites`.
- `templates.ts:contactVars` e `email-marketing.ts` leem o **próximo agendamento** do contato para variáveis de mensagens/e-mails.
- `machine-stop.ts` ("parar quando o contato agendar") e a Máquina de sistema `follow-up` ("contatos sem agendamento") leem `appointments`.
- `brain-data.ts`/`reply-data.ts` levam `offerings` e `professionals` para o Cérebro e para respostas de preço; `ai-prompt.ts` leva só o link.
- Relatórios/painel: `panel_summary`, `panel_compare`, `service_dashboard`, `report_*`, `radar`, `talk_today`, `alerts` (inclui `pending_approval`, `unconfirmed_tomorrow`), `contact_profile`, `jornada_contato`, `painel_naya` (visão da equipe Naya) lêem `appointments`.
- Assistente/MCP -> `change_appointment`, `appointments` insert, `free_professionals`.

#### 4.2 Se a Agenda fosse desligada isoladamente
"Desligar" tem 3 níveis; só o 1º existe como chave de produto:

| Nível | Existe? | Efeito [C] |
|---|---|---|
| `client_settings.booking_enabled=false` | Sim (Configurações > Atendimento) | Some o link e `/agendar` mostra "indisponível"; `bookingChat`/`rescheduleChat`/`declineAppointment` retornam null (a Naya "não mexe na agenda sozinha"); IA recebe `bookingUrl=null`. **Não** desliga: Agenda interna, triggers, lembrete/confirmação de agendamentos já existentes, falta, NPS, indicações, relatórios. |
| Ocultar menu Agenda por permissão (`agenda`) | Sim | Só UI e RLS de escrita; automações e métricas continuam. |
| Remover tabelas/triggers | Não | Quebraria o que está abaixo. |

Se `appointments` deixasse de existir/receber dados:
1. **Lembrete 1h, confirmação 24h, detecção de falta**: nada é agendado (somem). Confirmação "1/2/3" deixa de ter alvo.
2. **NPS**: continua pelo fluxo de conversa encerrada (não depende de agenda para disparar), perde `appointment_id/professional_id` (NPS por profissional some) e o bloqueio "agendamento ainda aberto".
3. **Indicações**: não progridem (`agendou/compareceu`); prêmios não liberam.
4. **Máquinas personalizadas** com gatilhos `agendamento_criado/compareceu/faltou/cancelou` e variáveis de agendamento ficam sem eventos; follow-up "sem agendamento" passaria a tratar todos como sem agendamento (**risco de disparo em massa** [H]).
5. **Painel, resumo diário, relatórios, Radar, jornada do contato, painel Naya**: métricas de agendamento/comparecimento/faltas = 0; `talk_today` perde o motivo `confirmar`; alerta `pending_approval` some. A regra "métricas só em funções do banco" mantém o front sem quebrar, mas os valores zeram.
6. **IA do cliente**: o LLM continua respondendo (não depende de agenda), mas o fluxo "agendar pela conversa" cai no link ou no repasse à equipe; o menu "Agendar um horário" sem `bookingUrl` nem `como_agendar` devolve null.
7. **Onboarding** (`onboarding.ts`) continua cobrando serviços e profissionais; "Agenda pronta?" mostra pendências.
8. **Serviços e profissionais** não são só da Agenda: Cérebro, preços, Artes/Legendas, indicações e relatórios os usam (4.1).
9. **Questionários**, **pesquisas personalizadas**, **cadastro lead** não dependem da Agenda (lead só liga ao "agendar" como motivo para pedir dados).

---

### 5. Achados priorizados

| # | Achado | Tipo | Gravidade |
|---|---|---|---|
| 1 | Lembrete/confirmação no WhatsApp oficial fora da janela de 24h não saem (modelos aprovados não submetidos, F05). Na prática, quem agenda e some por >24h não é lembrado. | [C] + FALTA F05/F05b | Alta (produto) |
| 2 | Mensagem "te aviso por aqui quando a equipe confirmar" (`booking-chat-rules.ts:bookingRequestedMessage`, `confirmado/[id]/page.tsx`) **sem aviso implementado** na aprovação/recusa. `appointments_custom_machines` só dispara em INSERT (e em compareceu/faltou/cancelou), e `triggerStillHolds` pula `pendente`; a aprovação (`pendente->marcado`) não gera evento. | [C] | Alta (promessa ao cliente) |
| 3 | Agendamento online/`pendente` nunca expira e prende o horário; não há job de expiração nem de limpeza de `booking_holds`. | [C] ausência | Média |
| 4 | Página pública sem verificação de telefone nem limite por IP: possível agendar em nome de número alheio (reaproveita cadastro) e travar horários com cookies novos. | [H] | Média/Alta |
| 5 | `bookOnline` lê `booking_holds` por `token`+`starts_at` sem `client_id`; protegido hoje pela chave composta (defesa em profundidade a adicionar). | [H] | Baixa |
| 6 | Online sem conversa -> confirmação/lembrete falham ("Contato sem conversa em nenhum canal"). Contato criado na página só tem telefone. | [C] (caminho do código) | Média/Alta |
| 7 | Fuso `-03:00` fixo na agenda (cliente fora de UTC-3 teria horários errados); automações usam `clients.timezone`. | [C] | Média |
| 8 | `configuracoes` x `catalogo`: action de serviços/profissionais exige uma permissão e a RLS outra. | [C] | Baixa |
| 9 | Comparecimento é 100% manual; quem esquece vira `faltou` automaticamente depois de 30 min do fim e infla faltas/reengajamento (janela de 7 dias). | [C] | Média |
| 10 | Pesquisa anônima: anti-duplicidade por cookie; indicação: código curto. | [C]/[H] | Baixa |
| 11 | `submitSurvey` pode deixar convite "respondido" sem resposta se o insert falhar. | [C] | Baixa |
| 12 | `cancel_notice_hours` e `deposit_*`/`pix_*` presentes em `client_settings` sem uso aparente na jornada de agendamento. | [H] | Informativa |
| 13 | Vestígios: `professionals.calendar_id`, `appointments.google_event_id` (Google descartado); `appointments.source='importado'` sem importador encontrado. | [C]/[H] | Informativa |
| 14 | Todo o acionamento automático depende de um único worker/cron; falha dele interrompe lembrete, confirmação, falta, NPS e e-mail marketing juntos. Há batimento (`worker_heartbeats`, `/api/health/worker`). | [C] | Média |

---

### 6. Cobertura de testes (lida, não executada)

Existem: regras puras de agendar/remarcar (`agendar-conversa`, `remarcar-cancelar`), `schedule-rules`, `booking-horarios-dia`, `day-availability`, `horario-concorrido`, `agenda-ui`, `agenda-readiness-loader`, `agenda-horarios-acoes`, `agenda-salvar-dias`, `agenda-isolamento-formulario` (createAppointment), motor de confirmação (`confirmacao*`, `confirmacao-humano`, `confirmacao-motor`, `confirmacao-numerada`), `lembrete`, `falta-deteccao`, `encerramento`, `nps*`, `pesquisas`, `survey-rules`, `questionario-*`, `resumo-diario`, `daily-summary-*`, `pending-actions`, `indicacoes` (regras), `invite-window`, e integração (PGlite/Supabase): `isolamento`, `rls-visibilidade`, `travas`, `horarios-por-dia`, `pesquisas`, `questionarios`, `nps`, `falta-deteccao`, `lembrete`, `agendador`.

**Sem teste direto (grep por símbolo em `tests/`: 0 ocorrências):** `bookOnline`, `holdSlot` (página pública), `bookingChat`, `rescheduleChat` (parte com banco), `changeAppointment` (action; a RPC é coberta), `submitSurvey`, `submitSurveyResponse`, `joinReferral`, `createNpsInvite`, `confirmWhileHuman` (indireto por `confirmacao-humano.test.ts`), trigger `referrals_on_appointment` (nome não aparece; `travas`/`isolamento` tocam `referrals`), `appointments_track` (nome não aparece). Nenhum teste de carga/abuso da página pública.
CLAUDE.md exige "toda rota nova precisa de teste que prove isolamento entre empresas": para as rotas públicas desta área a prova é indireta (RLS genérica), não por rota.

---

### 7. Conferência com `docs/FALTA.md`

- Feito: Agenda, NPS, Pesquisas, lembrete 1h (PR #112/#113), janela de 30 dias entre convites, detecção de falta (sem conferência real em A/B), F12 (confirmação/lembrete provados no gateway), F32 (validade de prêmio no fuso).
- Aberto relevante: **F05** (modelos Meta, decisão do dono), **F05b** `[~]` (estado `fora_da_janela` pronto; falta validação real no WhatsApp oficial), **F10** `[~]` (reenvio limitado), **F01** (resumo diário parado por empresa demo).
- Obsoleto: "Aviso ao profissional por e-mail ao marcar, remarcar ou cancelar" e atribuição por anúncio. Não existe notificação ao profissional.
- Planejado sem código: Naya Connect `AppointmentSync` (só comentários em `automations.ts` e doc `NAYA_CONNECT.md`), sinal Pix no agendamento, cobrança automática de questionário obrigatório, modelos Meta.

---

### 8. Limites desta auditoria (não verificado)

Não executei testes, build, SQL, nem vi dados reais (produção/Supabase). Não confirmei o estado aplicado das migrations no banco remoto (FALTA menciona algumas como aplicadas). Não li a UI completa de `agenda/page.tsx`, `configuracoes/atendimento` e `cadastros` (só pontos de permissão, ações e leituras). Itens marcados [H] dependem de execução ou leitura adicional (p. ex.: confirmação de `add_tenant_keys` em `appointments.professional_id`, imutabilidade de respostas de questionário, valores reais de `active` das automações em produção).

## Anexo C: CRM/Radar, Contatos, Relatórios, Campanhas, E-mail marketing, Máquinas, Equipe, Painel


Repositório auditado: `/Users/home/naya-indice` (somente leitura). Data da auditoria: 21/10/2026.
Método: leitura de código, migrations, docs/FALTA.md, docs/FASE_C*.md e dos testes em `tests/`. Nada foi executado, nenhum banco/rede foi tocado.

Convenção: **[PROVADO]** = visto no código/migration/teste (caminho citado). **[HIPÓTESE]** = inferência que precisa de teste em ambiente real.
Estados: implementado / parcial / planejado / descontinuado.

---

### 0. Modelo de tenant e permissão (vale para tudo abaixo)

[PROVADO]
- `client_id` nunca vem do navegador: todo caminho resolve a empresa pelo **slug** com o cliente de sessão (`supabase.from("clients").select(...).eq("slug", slug)`), então a RLS de `clients` só devolve empresas das quais a pessoa é membro (ou equipe Naya). Ver `src/lib/data.ts:getClientBySlug` (404 se não achar) e o padrão `context()/formContext()` em cada `actions.ts`.
- Permissão de gravação: `rpc("has_perm", {target, perm})` (SQL `public.has_perm`, `20260927000001_base.sql:72`) ou `myPerms()` (`rpc my_perms`). "Ver como" só afeta menus/telas (`src/lib/data.ts:viewAs`); gravação continua com a permissão real.
- Quase toda ação grava com o cliente da **sessão** (RLS decide). `createAdminClient()` (service_role) aparece em: importar/criar contato (`resolveContact`), `deleteContact` (só Storage/log), `replyNps` (e-mail do contato), convite por link, e-mail marketing/worker, descadastro público, webhook do Resend, cron. Sempre com `.eq("client_id", ...)` nos pontos conferidos.
- Crons (`/api/cron/*`): `CRON_SECRET` comparado com `timingSafeEqual`; ficam fora do `proxy.ts` (matcher exclui `api/cron`). Rotas públicas permitidas em `src/proxy.ts` `PUBLIC_PATHS`: `/arte/`, `/sair-email`, `/api/email/descadastro`, `/api/email/resend-webhook`, `/convite`, `/indicacao`, `/minhas-indicacoes`, `/agendar`, `/pesquisa`, `/q/`.
- Teste de isolamento: `tests/integration/isolamento.test.ts` + `tests/integration/rls-visibilidade.test.ts` (snapshot `__snapshots__/rls-visibilidade.json`, 86 tabelas × 6 papéis × select/update/delete). Todas as tabelas do domínio abaixo (contacts, crm_*, automations*, email_templates, campaigns, content_arts, art_templates, reports, meeting_minutes, tags, export_log, invites, roles, members...) estão no snapshot. `email_quota_usage` não está (RLS ligada sem policy, só service_role; ver F21).

#### Achado transversal A1 (leitura aberta a qualquer membro) [PROVADO]
A policy `ver` das tabelas "por módulo" é `can_access(client_id)` (qualquer membro da empresa, mesmo sem a permissão do módulo): `20260927000001_base.sql:~590-600` e a versão "barata" em `20261118000001_rls_barata_lote2.sql`. O snapshot confirma: a "Recepção" e "sem permissões" **leem** `contacts` (2 linhas), `automations` (8), `automation_runs` (5), `members`, `roles`, `crm_filters`, `message_templates`, `brand_kits`, `team_messages`.
Consequência prática (páginas sem barreira de permissão, só o menu esconde):
- `src/app/c/[slug]/contatos/page.tsx` e `contatos/[id]/page.tsx`: **não** têm `NoAccess`; `canEdit` só controla botões. Quem não tem `clientes` (ex.: perfil Recepção, Marketing, Profissional sem... ) vê a lista e a ficha por URL direta. O menu usa `perm: "clientes"` (`src/lib/nav-areas.ts:14`), mas a página não.
- `c/[slug]/page.tsx` (Dashboard) e `primeiros-passos/page.tsx` não têm gate: qualquer membro vê. As métricas SQL (`panel_summary` etc.) são `security invoker` e respeitam só `can_access`.
- Leitura de `contacts` pela API do Supabase com o token da pessoa também funciona (a RLS de leitura é por empresa, não por módulo). Decisão de produto ou falha? **[HIPÓTESE]**: não há comentário dizendo que é intencional para `contacts`; os testes só garantem "não vaza entre empresas".
- Já `radar`, `maquinas`, `relatorios`, `campanhas`, `etiquetas`, `mesclar` têm gate de página (NoAccess/notFound) e as ações têm gate de permissão.

#### Achado transversal A2 (permissão `equipe` equivale a dono) [PROVADO]
`roles`/`members` têm policy `for all using has_perm(client_id,'equipe')` (`base.sql:576-579`) e não há trigger que proteja o perfil `is_owner` (grep `is_owner` só em base/perfil/lote1). Quem tem `equipe` pode, via `setUserProfile`/`createInvite`/`saveProfile` (`configuracoes/usuarios/actions.ts`) atribuir o perfil Dono a alguém ou editar o próprio perfil e se dar `excluir_contatos`/`exportar_dados`. A UI só impede mudar o próprio perfil (`userId === me`), a API não. Os presets (`src/lib/profiles.ts`) não dão `equipe` ao Gerente, então o risco é para quem o dono promover.

---

### 1. Resumo de estado (visão rápida)

| Funcionalidade | Estado | Observação principal |
|---|---|---|
| Radar: listas inteligentes (regras) | implementado | regras fixas em `SMART_LISTS` (não é IA, apesar do título "Recomendações do Cérebro da IA") |
| Radar: filtros salvos, fila de mensagens, modelos | implementado | modelos da Meta nunca submetidos (F05 em aberto) |
| Funil/Pipeline (manual + automático) | implementado | paginação; arrastar exige `clientes`, ver exige `radar` |
| Jornada do contato | implementado, só em Conversas | SQL `contact_journey`; não aparece em Contatos/ficha; inclui marco "Comprou" (tabela `sales`) |
| Contatos: lista, ficha, busca, filtros | implementado | sem gate de página (A1) |
| Contatos: mesclar | implementado | forte (SQL com varredura de FKs + teste) |
| Contatos: importar CSV | implementado | até 500 linhas/2 MB, só CSV, prévia + importar |
| Contatos: exportar | implementado | gate `clientes`+`exportar_dados` + auditoria `export_log` |
| Contatos: excluir (LGPD, F08) | implementado | só `excluir_contatos`; preserva conversas |
| Contatos: foto de perfil | parcial | baixa foto só de gateway/Instagram; aparece só em Conversas/Questionários, não na lista nem na ficha |
| Etiquetas e gestão de etiquetas | implementado | `tags` + RPCs `tag_*` |
| Relatórios (gerador, apresentação, PPTX, PDF) | implementado | sem teste do fluxo `generateReport` |
| Atas de reunião (+IA, DOCX) | implementado | sem teste funcional |
| Campanhas: Criador (WhatsApp em massa) | parcial | só WhatsApp; status nunca vira "concluída"; sem modelo aprovado (F05) |
| Campanhas: Artes, modelos, legendas, IA | implementado | risco SSRF de imagem (A3) |
| Kit da marca | implementado | em Configurações > Marca (`configuracoes`) |
| Limpeza de fotos de artes (cron) | implementado | só `pickOrphans` testado |
| Indicações (campanhas/indicacoes) | implementado (fora do foco) | páginas públicas `/indicacao`, `/minhas-indicacoes` |
| E-mail marketing (máquinas "para um público") | implementado | serviço depende de env do Resend |
| E-mail individual / teste | implementado (F24) | D06 pendente do dono |
| Webhook Resend / descadastro / quota global | implementado | entrega real do webhook ainda não observada (F20) |
| Máquinas de sistema (confirmação, lembrete 1h, encerramento, follow-up, NPS, detecção de falta) | implementado | F05/F10 parciais |
| Máquinas personalizadas (C.1/C.3/C.4) | implementado, **mas só WhatsApp oficial** (A4) | gateway não suportado |
| Máquinas por canal/passo, e-mail por passo | implementado | |
| Aniversário (máquina personalizada via cron SQL) | implementado | tipos legados 'aniversario','reativacao','falta' ficaram no CHECK sem card |
| Eventos/Integrações (Naya Connect, `integracao.*`) | planejado | fase D do desenho, sem código |
| Equipe (chat interno) | implementado | `/equipe` = chat da equipe, **não** gestão de usuários |
| Usuários/convites/perfis | implementado | `configuracoes/usuarios` (A2) |
| Primeiros passos | implementado | sem teste; sem gate |
| Painel inicial `c/[slug]` | implementado | sem gate (A1) |
| Painel Naya `/painel` (equipe) | implementado | `staff_overview` filtra por `is_staff()` |
| Métricas (funções SQL) | implementado | `docs/METRICAS.md`; testes em `tests/integration/metricas.test.ts` |
| Barra "Peça para a Naya" (command-bar) | implementado | não é busca: é comando por regex + IA opcional |
| Telegram nas máquinas/radar | descontinuado | resíduos de texto (ver §13) |

---

### 2. CRM / Radar

#### 2.1 Radar (listas, funil, fila, modelos)
- **Finalidade**: dizer com quem falar (listas por regra), funil de vendas por contato, fila de mensagens da IA/lembretes à equipe, filtros salvos e modelos de mensagem.
- **Páginas/componentes**: `src/app/c/[slug]/radar/page.tsx` (abas `listas|funil|fila|modelos`), `radar/layout.tsx`, `src/components/pipeline-board.tsx`, `template-editor.tsx`, `temperature-select.tsx`, `nps-reply.tsx`.
- **Libs**: `src/lib/radar.ts` (`SMART_LISTS`: aniversarios, sumiram, sem_resposta, quentes, qualificados_parados, faltaram, pos_atendimento, nps_sem_resposta, detratores, promotores, frequentes; `PIPELINE`; `countList`, `listRows` com `limit=100`).
- **Server actions** (`src/app/c/[slug]/actions.ts`, todas via `formContext(form, perm)`):

| Action | Permissão | Tabela |
|---|---|---|
| `queueTasks` | `radar` | `crm_tasks` (kind `mensagem_ia`/`contato_equipe`) |
| `updateTask` | `radar` | `crm_tasks` |
| `saveFilter`/`deleteFilter` | `radar` | `crm_filters` |
| `saveTemplate`/`deleteTemplate` (soft: `active=false`) | `radar` | `message_templates` (RLS: `automacoes` OU `radar`) |
| `loadPipelineStage` | `radar` | leitura `contact_crm` |
| `setPipelineStage`, `setContactTemperature` | `clientes` | `contacts.pipeline_stage/temperature` |

- **SQL/migrations**: `20260929000001_radar.sql` (colunas em `contacts`, `crm_filters`, `crm_tasks`, visão `contact_crm` com `security_invoker`), `20261023000001_pipeline_manual_aprovacao_cpf.sql` (etapa manual `pipeline_stage`; automática calculada na visão quando nula), `20261203000001_identidade_etiquetas_exportacao.sql` (visão reescrita por regexp para excluir cadastros mesclados; fragilidade de migration, mas testada), `20261115000001_indices_de_desempenho.sql`.
- **Jobs**: fila `mensagem_ia` consumida por `pg_cron` `mensagem-ia-worker` (`*/5 * * * *`, migration `20261110000001_mensagem_ia_worker.sql`) chamando `/api/cron/mensagem-ia` > `src/lib/mensagem-ia.ts:processDueMensagemIa` (RPC `claim_crm_tasks(20)`, `for update skip locked`, reclaim em 10 min).
- **Integrações externas**: canais (WhatsApp oficial/gateway, Instagram) via `deliverToChannel`.
- **Estado**: implementado. Testes: `tests/integration/isolamento.test.ts` (bloco "Radar"), `funil-paginacao.test.ts`, `travas.test.ts`, `mensagem-ia.test.ts` (unit e integration), `menu-radar.test.ts`. **Não há teste da página/ações** (`queueTasks`, `saveFilter`, `loadPipelineStage`).
- **Tenant/permissão**: slug > `clients` (RLS) > `has_perm`. `crm_tasks` e `crm_filters` escrita `radar`; leitura de `crm_tasks` exige `radar` (snapshot: recepção 0 linhas); leitura de `crm_filters` é `can_access`.
- **Limitações [PROVADO]**:
  - O worker `mensagem-ia` **não tem nova tentativa** em erro transitório: qualquer `!sent.ok` vira `falhou` (`src/lib/mensagem-ia.ts:processOne`, linhas finais). O F10 (nova tentativa) só cobriu automations (`retryDelayMinutes`). Fora da janela de 24h do WhatsApp oficial a tarefa também vira `falhou` (sem estado "fora_da_janela" como em automations).
  - Sem marca de "envio incerto" (`send_started_at`) no worker mensagem-ia: uma queda entre enviar e gravar pode causar reenvio no reclaim de 10 min (**[HIPÓTESE]** de duplicidade; a proteção existe só em `automations.ts:sendFromRun`).
  - Sem batimento (`worker_heartbeats`) para `mensagem-ia`, `resumo-diario` e `limpeza-fotos`; só `automations` grava (`src/app/api/cron/automations/route.ts`).
  - Listas do Radar mostram no máximo 100 linhas (`listRows` limit padrão); a contagem do cartão é exata.
  - Sem índice único: o mesmo contato pode ser enfileirado várias vezes (`crm_tasks`, só índice `(client_id, created_at)`).
  - "Recomendações do Cérebro da IA" (título da tela) são regras SQL/TS fixas; não usam IA.
  - Variável morta: `manager = hasPerm(perms,"radar")` em `radar/page.tsx` (sempre verdadeira dentro da página).
  - `CHANNELS` em `radar/page.tsx:20` ainda lista `telegram` (descontinuado).

#### 2.2 Jornada do contato
- SQL `public.contact_journey(contact)` (`20261026000001_jornada_contato.sql`): marcos reais (Iniciou conversa, Agendou, Compareceu, Comprou). Usado só em `src/app/c/[slug]/conversas/page.tsx:140`. Teste: `tests/integration/metricas.test.ts:260-267` (inclui isolamento entre empresas).
- Estado: implementado, escopo estreito. O marco "Comprou" depende de `sales`, enquanto o CLAUDE.md diz "vendas fora do sistema" (tabela e função continuam).

---

### 3. Contatos

#### 3.1 Lista, ficha, criar/editar
- **Páginas**: `contatos/page.tsx` (busca, filtro "incompletos", etiqueta, paginação 50), `contatos/[id]/page.tsx` (ficha, memória, agendamentos, NPS, questionários, e-mail individual, pesquisa NPS, excluir), `contatos/layout.tsx` (usa `AreaShell` "radar", sem gate).
- **Actions**: `createContact` (`clientes`), `updateContactProfile` (`clientes`), `createNpsInvite` (sessão/RLS, sem `has_perm` explícito; confere a janela de 30 dias com `isInsideInviteWindow`), `deleteMemory` (RLS), `setConversationTags` (RPC `set_contact_tags`, confere via banco).
- **Identidade única**: `src/lib/contact-resolve.ts` + `contact-match-rules.ts` (telefone/e-mail/CPF iguais = mesma pessoa; nome parecido pede confirmação). Testes: `contact-resolve.test.ts`, `contatos-identidade-unica.test.ts`, integration `identidade-contatos.test.ts`. Usa admin com `client_id` explícito.
- **Tabelas**: `contacts`, `contact_identities`, `contact_memory`, `contact_resolution_log`; índices únicos de telefone, e-mail (lower) e CPF por empresa.
- **Limitação [PROVADO]**: cadastro manual e importação **gravam `consent_at = agora`** com canal "cadastro manual"/"importação de planilha" (`contact-resolve.ts:155` + chamadas em `actions.ts`). Isso registra um "consentimento" que a pessoa não deu (decisão LGPD a validar com o jurídico, F46; **[HIPÓTESE]** de risco legal).
- **Estado**: implementado.

#### 3.2 Mesclar
- Página `contatos/mesclar/page.tsx` (gate `clientes`, `notFound()`), action `mergeContactsAction` (`contatos/mesclar/actions.ts`) > RPC `merge_contacts` (`20261203000001_...sql:203`): confere `has_perm(owner,'clientes')`, mesma empresa (`s.client_id <> d.client_id` bloqueia), move 14 tabelas, varre **todas** as FKs para `contacts` e aborta se algo ficar para trás, grava `contact_merge_log`. `merge_contacts_core` revogada de authenticated (só service_role). Irreversível (checkbox "entendi").
- Testes: `tests/unit/fusao-contatos.test.ts`, `tests/integration/identidade-contatos.test.ts`. Estado: implementado, robusto.

#### 3.3 Importar / modelo
- `contatos/modelo/route.ts` (GET, gate `clientes`, 403), importação em `actions.ts:previewImportContacts`/`importContacts`/`runImport`, componente `import-contacts-form.tsx`. Só CSV, máx. 2 MB, 500 linhas (`IMPORT_LIMIT`), duas etapas (prévia sem gravar, depois importar). Nunca atualiza existente (repetido é ignorado). Admin client com `client_id` do servidor. Teste: `tests/unit/importacao-previa.test.ts`, `csv.test.ts`, `planilhas.test.ts`.
- Limitações [PROVADO]: não aceita XLSX; tudo acima de 500 linhas é descartado em silêncio (só aparece no aviso `truncated`); sem job (síncrono na action; 500 `resolveContact` em sequência pode estourar tempo, **[HIPÓTESE]**).

#### 3.4 Exportar contatos / outras planilhas
- `exportar/contatos/route.ts` (POST, `exportGate(slug,"clientes")` = permissão do módulo **e** `exportar_dados`), `exportar/route.ts` (GET conversas→`conversas`, agendamentos→`agenda`, satisfação→`nps`), `relatorios/exportar/route.ts` (`relatorios`). `src/lib/export-access.ts`: `exportGate` + `logExport` (grava `export_log` com admin; **sem registro, sem arquivo**). `src/lib/export-engine.ts`, `csv.ts` (neutraliza fórmulas `= + - @`). Limite `EXPORT_MAX`; mesclados fora (`contact-filter.ts:22 merged_into is null`). Testes: `exportacao.test.ts`, `planilhas.test.ts`. Migration `20261203000001_...` (`export_log`).
- Estado: implementado, boa auditoria. Observação: exportações de conversas/agendamentos/satisfação cortam em 20.000 linhas (`.limit(20000)`) sem aviso.

#### 3.5 Excluir contato / LGPD (F08)
- `deleteContact` (`actions.ts`): `excluir_contatos` + digitar EXCLUIR > RPC `delete_contact` (`20261205000010_f08_exclusao_contato.sql`, confere `has_perm(client_id,'excluir_contatos')`, transação única, log `contact_deletion_log` sem dado pessoal, `revoke delete on contacts` do papel authenticated) > remove foto do bucket `fotos-contatos` > registra resultado. Conversas/mensagens/mídia **preservadas** como "Contato excluído" (decisão de produto de 08/10).
- Testes: `unit/f08-exclusao-contato.test.ts`, `integration/f08-exclusao-contato.test.ts`. Estado: implementado.
- Limite [HIPÓTESE]: o corpo das mensagens preservadas pode conter nome/telefone/CPF digitados pelo cliente; a exclusão não anonimiza texto.

#### 3.6 Foto de perfil
- `src/lib/contact-photo.ts:refreshContactPhoto` (chamada em `core.ts:138` na chegada de mensagem, com `Promise.race` para nunca atrasar), bucket privado `fotos-contatos` (policy `has_perm(...,'conversas')`, migration `20261129000001_foto_contato.sql`), adaptadores com `profilePhoto`: **gateway e Instagram** (não o WhatsApp oficial). Exibição: `conversas/page.tsx` e `questionarios/actions.ts` (URL assinada). Teste: `foto-contato.test.ts`, `foto-perfil-gateway.test.ts`.
- Estado: parcial. A foto não aparece na lista de Contatos nem na ficha (grep `photo` em `contatos/*` vazio). Atualiza a cada 7 dias (`PHOTO_REFRESH_DAYS`).

#### 3.7 Etiquetas e gestão
- Páginas `contatos/etiquetas/page.tsx` (gate `clientes`) + `etiquetas/actions.ts` (`createTag`, `updateTag`, `mergeTags`, `archiveTag`, `deleteTag`, todas com `has_perm clientes` em `context()`), ações em lote `contatos/bulk-actions.ts:bulkTag` (`clientes`, RPC `contacts_tag_apply`, lotes de 500). SQL: `20261201000001_etiquetas_gestao.sql` (legado), `20261203000001_...` (tabela `tags`, trigger `contacts_tags_canonical`, RPCs `tag_*`). Teste: `integration/etiquetas-gestao.test.ts`, `unit/selecao-contatos.test.ts`, `contact-filter.test.ts`.
- Estado: implementado. Funções legadas `rename_contact_tag`/`delete_contact_tag` ficaram no banco (possível código morto, **[HIPÓTESE]**).

---

### 4. Relatórios, atas e apresentação

- **Páginas**: `relatorios/page.tsx` (gerador + histórico), `relatorios/r/[id]/page.tsx` (documento/PDF por impressão), `r/[id]/apresentacao`, `r/[id]/editar`, `relatorios/atas/page.tsx`, `atas/[id]`. `relatorios/layout.tsx` faz o gate `relatorios` (mostra aviso se não tiver).
- **Actions**: `relatorios/actions.ts` (`generateReport`, `saveSlides`, `deleteReport`), `atas/actions.ts` (`createAta`, `updateAta`, `deleteAta`, `generateMeetingMinutes` com IA da empresa). `context()` usa `has_perm('relatorios')`; excluir confia na RLS ("só quem gerou ou o dono").
- **Libs**: `report-builder.ts` (seções: resumo, atendimento, evolucao, agenda, servicos, clientes, nps, cerebro, sugestoes; modelos dono/atendimento/marketing/completo), `report-builder-data.ts` (RPCs `report_series`, `report_channels`, `report_professionals`, `report_offerings`, `report_customers`, `report_top_visitors`, tudo com cliente de sessão), `report-store.ts`, `report-pptx.ts` (PPTX no navegador, pptxgenjs), `ata-docx.ts`, `meeting-minutes*.ts`, `reports.ts` (períodos).
- **Tabelas/migrations**: `20260929000002_relatorios.sql`, `20261028000001_atas_de_reuniao.sql` (`meeting_minutes`), `reports` (slides em jsonb).
- **Jobs**: nenhum. **Externo**: IA da empresa para a ata (`chat({task:"report"})` dentro do teto diário).
- **Estado**: implementado. Testes: `slides.test.ts` (unit), `metricas.test.ts` (funções SQL), `periodo-relatorios.test.ts`, `graficos-pizza.test.ts`, `integration/relatorio-fora-do-horario.test.ts`. **Sem teste** de `createReport`/`saveSlides`/atas (só RLS no snapshot).
- **Limitações [PROVADO]**: `canFinance` ainda é passado ao formulário (`relatorios/page.tsx`) embora a seção de vendas tenha sido retirada; `report_*` ainda devolvem `revenue` (a UI de seções não oferece). `saveSlides` só permite mudar capa e próximos passos (`mergeEditable`). Conteúdo da ata (até 6000 caracteres) vai ao provedor de IA quando se usa "organizar com IA" (privacidade, ver regra de nota no CLAUDE.md sobre dados enviados a terceiros).

---

### 5. Campanhas / Marketing Digital

- **Gate**: `campanhas/layout.tsx` (`campanhas` ou NoAccess); actions com `has_perm campanhas` em `artes`, `criador`, `indicacoes`; **`legendas/actions.ts` não tem `has_perm`** (ver abaixo).

#### 5.1 Criador de campanhas (WhatsApp em massa)
- `campanhas/criador/*`, `criador/actions.ts` (`createCampaign`, `saveMessage`, `saveArtChoice`, `attachBlankArt`, `saveAudience`, `dispatchCampaign`, `cancelCampaign`, `deleteCampaign`, `duplicateCampaign`), libs `campaigns.ts`, `campaign-audience.ts`.
- Tabelas: `campaigns` (`20261002000001_atendimento_agenda_campanhas.sql`; status só `rascunho|agendada|na_fila|cancelada`), `crm_tasks.campaign_id` + policies `campanha: ver/incluir/cancelar` (permissão `campanhas`). Envio real pelo mesmo worker `mensagem-ia` (sem job próprio).
- Teste: `unit/campanha-publico.test.ts` (`audienceFromForm`), `unit/campanhas.test.ts`. Sem teste de `dispatchCampaign`.
- **Limitações [PROVADO]**:
  - Status da campanha **nunca** passa de `na_fila`/`agendada` (nada atualiza ao concluir; a tela deriva contagem de `crm_tasks`).
  - `audienceRows(..., limit = 2000)`: público acima de 2000 é cortado em silêncio.
  - `dispatchCampaign` não é atômico: lê `status = rascunho`, insere tarefas, depois atualiza; sem unique `(campaign_id, contact_id)`, dois cliques simultâneos podem duplicar envios (**[HIPÓTESE]**, depende de dupla submissão).
  - Texto livre: fora da janela de 24h do WhatsApp oficial a tarefa vira `falhou` (F05: sem modelo aprovado). Pelo gateway não oficial **não há guarda de "envio em massa"** (regra do CLAUDE.md diz que o gateway não substitui a via oficial em massa); o único freio é o lote de 20 por 5 minutos do worker (**[HIPÓTESE]** que isso basta contra banimento).
  - O mesmo contato pode receber a campanha duas vezes se estiver em duas campanhas; sem teto por contato para `mensagem_ia` (o teto diário só existe no follow-up/máquinas).

#### 5.2 Criador de artes, modelos, legendas, kit da marca
- Páginas `campanhas/artes/*` (lista, editor `[id]`, `modelos`, `modelo/[id]`, rota `imagem` PNG), `campanhas/legendas`, componentes `art-editor.tsx`, `art-create-form.tsx`, `art-model-form.tsx`, `ai-copy-form.tsx`.
- Libs: `arts.ts` (templates/formatos, `OFFICIAL_MODELS` no código), `art-render.tsx` (Satori/`next/og`, rota pública `src/app/arte/[id]/route.tsx` por link assinado `art-sign.ts`), `art-pptx.ts`, `art-text.ts`, `art-model-pick.ts` (IA escolhe modelo, dentro do teto), `art-photos.ts`, `photo-prep.ts`, `copies.ts`, `brand-kit*.ts`.
- Tabelas: `content_arts`, `content_copies` (`20261001000001_campanhas.sql`), `art_templates` (`20261121000001`), `brand_kits` (`20261114000001`, `20261130000001_kit_marca_sem_fotos.sql`), buckets `artes` (público de leitura por caminho) e `marca`.
- **Job**: `pg_cron` `limpeza-fotos-artes` (`30 6 * * *`, migration `20261122000001_limpeza_fotos_artes.sql`) > `/api/cron/limpeza-fotos` > `art-photos.ts:cleanupArtPhotos` (apaga fotos órfãs há mais de 60 dias, relê as referências antes de apagar; `?dry=1` lista). Teste: só `pickOrphans` (`unit/art-photos.test.ts`); remoção real sem teste. Raiz do bucket lida com `limit 1000` (mais de 1000 pastas de empresa não seriam todas varridas, **[HIPÓTESE]**).
- Docs: `docs/ROADMAP_CRIADOR_DE_ARTES.md` está marcado como análise de 02/10 e **não** descreve o estado (Konva/cena JSON/Canva OAuth **não existem**; planejado/descartado).
- Kit da marca: `configuracoes/marca/actions.ts` exige `configuracoes` (o perfil "Marketing" não edita o kit).
- **A3 (risco SSRF de imagem) [PROVADO no código, exploração = HIPÓTESE]**: `cleanContent` mantém qualquer `photo` com 400 caracteres (`arts.ts:72`) e `art-render.tsx:33`/`art-pptx.ts:80` aceitam qualquer `^https?://`. A rota autenticada `campanhas/artes/imagem?d=<base64>` renderiza conteúdo vindo do endereço, e a rota pública `/arte/[id]` renderiza o salvo. O servidor busca a URL. `createArtFromModel` valida o prefixo `${client.id}/` (actions.ts:195), mas os outros caminhos de edição não. Quem tem `campanhas` pode apontar a foto para um endereço interno/arbitrário.
- **A5 `generateAiCopy`** (`legendas/actions.ts`) não chama `has_perm`; hoje só é barrada de forma indireta porque `ai_settings` só é legível com `configuracoes` (RLS), então quem tem `campanhas` sem `configuracoes` recebe "Nenhuma IA conectada" mesmo com IA ligada (**[HIPÓTESE]** sobre o efeito na UX; **[PROVADO]** a falta do gate e a RLS).
- Estado geral: implementado. Testes: `art-photos`, `arte-modelo-ia`, `arts-foco`, `integration/kit-da-marca.test.ts`.

#### 5.3 Indicações (pasta `campanhas/indicacoes`)
- `indicacoes/actions.ts` (`campanhas`), páginas públicas `src/app/indicacao`, `minhas-indicacoes`; tabelas `referral_*` (`campanhas.sql`). `addDaysISO` corrigido (F32). Teste: `unit/indicacoes.test.ts`. Estado: implementado (fora do foco desta auditoria, apenas registrado).

---

### 6. E-mail marketing e e-mail individual

- **Páginas**: `campanhas/email-marketing/page.tsx`, `modelo/novo`, `modelo/[id]` (templates), `individual/page.tsx`; `maquinas/email-marketing/{nova,[id]}` (máquinas "para um público").
- **Actions** (todas `has_perm('automacoes')`): `campanhas/email-marketing/actions.ts` (templates), `individual/actions.ts` (envio a um contato + teste), `maquinas/email-marketing/actions.ts` (criar/ligar/arquivar; ao desligar cancela execuções `agendado` com admin filtrado por `client_id`).
- **Libs**: `email-marketing.ts` (motor: `startDueExecutions`, `processEmailMarketing` com orçamento de 40 s), `email-marketing-rules.ts`, `email-individual.ts`, `email.ts` (`sendEmail`), `email-quota.ts`/`email-quota-rules.ts`, `email-unsubscribe.ts`, `email-request-config.ts`, `resend-webhook.ts`.
- **SQL**: `20261127000001_email_marketing.sql` (`email_templates`, `email_marketing_executions`, `client_email_settings`, `claim_email_marketing_runs`), `20261205000003_email_individual.sql` (`email_individual_sends`), `20261205000004_email_logo_tom.sql`, `20261213000001_email_quota_global.sql` (`email_quota_usage`, `reserve_email_quota`/`release_email_quota`, só service_role).
- **Job**: roda dentro de `/api/cron/automations` (`automations-worker`, `*/5`): `startDueExecutions` > `processEmailMarketing`. Fila separada (`claim_automation_runs` ignora `channel='email'`).
- **Externo**: Resend. Serviço **desligado por padrão** enquanto faltarem `RESEND_API_KEY`, `EMAIL_ALLOWED_FROM_DOMAINS`, `EMAIL_SHARED_DOMAIN`, `NAYA_SECRET`, `NEXT_PUBLIC_SITE_URL` (`emailServiceProblem`).
- **Rotas públicas**: `/sair-email/[contactId]?t=` (confirma por botão; token HMAC sem validade de propósito), `/api/email/descadastro` (POST clique único RFC 8058, valida token), `/api/email/resend-webhook` (assinatura Svix, 503 sem segredo, limite 64 KB, marca `email_opted_out_at` em **todas as empresas** em que o endereço existe, por desenho).
- **Proteções [PROVADO]**: reserva atômica da cota global antes do Resend (reserva devolvida se o Resend recusar; falha do contador abre o envio e deixa o Resend como barreira final), `Idempotency-Key = naya-mkt-<run id>`, reconferência por envio (máquina ligada, template ativo, descadastro, silêncio, teto, frequência de 3 dias, variáveis), 2 min de nova tentativa até `MAX_SEND_ATTEMPTS`, rodada limitada a 5.000 contatos (`EMAIL_LIMITS.perExecution`), 20 máquinas de e-mail ligadas por empresa (banco).
- **Testes**: `unit/email-marketing-rules.test.ts`, `email-marketing-motor.test.ts`, `email-individual*.test.ts`, `email-quota.test.ts`, `resend-webhook*.test.ts`, `link-secret.test.ts`, `integration/email-marketing.test.ts`, `f20-supressao-email.test.ts`, `f21-cota-email.test.ts`.
- **Estado**: implementado. Pendências reais: entrega real do webhook pelo Resend **ainda não observada** (F20); D06 (reabrir decisão de e-mail avulso); `docs/FASE_C2_EMAIL_MARKETING.md` está **desatualizado** (diz "implementada localmente, sem db push" e lista bounce/spam como pendência, mas F20/F21 e a produção já existem). Consentimento (`consent_at`) não é exigido para marketing (decisão LGPD pendente, doc C2).
- **Limitações**: sem aviso de "vazão" (~3 e-mails/s por ciclo de 40 s no máximo); `sair-email` não tem proteção contra enumeração além do HMAC (ok); descadastro por e-mail marketing não corta lembretes por WhatsApp (por desenho).

---

### 7. Máquinas de automação

#### 7.1 Visão geral e dependências
- **Telas**: `maquinas/page.tsx` (quadro por camada: Antes, Durante, Relacionamento, E-mail Marketing; filtros `email|jornada|arquivadas`), `maquinas/[id]/page.tsx` (+ `custom.tsx`), `nova/page.tsx` (apenas redireciona para `#criar`), `nova/evento/page.tsx`. Gate de página `automacoes` (NoAccess) e gate nas actions (`context()` com `has_perm automacoes`).
- **Libs**: `automations.ts` (629 linhas, o motor), `maquinas-rules.ts` (gatilhos, `MACHINE_MODELS`, `triggerStillHolds`, `retryDelayMinutes`, `dailyCapReached`, `channelReady`), `automacoes-board.ts` (textos/camadas), `automacoes-rules.ts`, `machine-stop.ts` (`stop_when`), `follow-up-rules.ts`, `maquinas-ui.ts`, `survey-rules.ts`, `invite-window.ts`.
- **Tabelas**: `automations` (kind, steps jsonb, channels, trigger_event, stop_when, cooldown_days, archived_at...), `automation_runs` (status: agendado, processando, enviado, pulado, falhou, concluido, cancelado, fora_da_janela, envio_incerto; `send_started_at`, `attempts`, `event_key`, `provider_id`), `email_templates`.
- **Jobs**: `pg_cron` `automations-worker` (`*/5`, migration `20261031000001_agendador_de_tarefas.sql`; URL reescrita para domínio próprio em `20261204000001_cron_dominio_proprio.sql`) > `/api/cron/automations` > `processDueAutomations(20)` (RPC `claim_automation_runs`, `for update skip locked`, reclaim 10 min; se `send_started_at` já gravado, **nunca reenvia**, vira `envio_incerto`). Worker também: `startDueExecutions`/`processEmailMarketing`, `retryParkedInbound` (F10), `checkGatewayConnections` (F47), `observeGatewayBackup`. Batimento `worker_heartbeats` (`20261205000011_worker_heartbeat.sql`, `/api/health/worker`). `pg_cron` `maquinas-aniversarios` (`5 * * * *`, SQL `custom_machines_birthdays`, `20261209000001`). `limpeza-historico-cron` (diário 07:15 UTC, `20261213000004`).
- **Dependências cruzadas [PROVADO]**:
  - **Conversas/canais**: tudo manda por conversa existente (`latestDeliverableConversation`, `src/lib/conversation-pick.ts`); sem conversa = `falhou` ("Contato sem conversa em nenhum canal") nas de sistema, `pulado` nas personalizadas. Máquina nunca cria conversa.
  - **Agenda**: gatilhos de banco em `appointments` (lembrete 1h, confirmação 24h, falta, agendamento criado/compareceu/faltou/cancelou); o motor reconfere o agendamento na hora (`NEEDS_VALID_APPOINTMENT`, `starts_at > agora`).
  - **NPS/pesquisas**: kind `nps` (+ `survey_id`), janela de 30 dias (`isInsideInviteWindow`, `automationSurveyGate`).
  - **Horário de funcionamento / silêncio**: `loadBusinessHours`, `isQuietNow`, `nextAllowedSend` (`20261214000001_horarios_por_dia.sql`).
  - **E-mail**: passos por canal (`steps[i].channels`), templates, cota global, descadastro.
  - **Core de canais**: `deliverToChannel` (modo teste F16/F17, janela 24h, transient/uncertain).
  - **IA**: **não** dependem de IA; mensagem sai com `author:"sistema"` e texto do template (a IA só entra na confirmação numerada via `core.ts`/`confirmacao-chat*`).
  - **Contatos**: compartilhados por todos os módulos (mesmo `contacts`, mesclagem move `automation_runs`, `crm_tasks`, `nps_*`, `survey_invites`, etc.; exclusão apaga `automation_runs`).
- **Kinds**: sistema ativos (`BOARD_ORDER`): confirmacao, lembrete (1h desde `20261213000003_lembrete_1h.sql`), encerramento (aviso 20 min + fechar 15 min depois), lead_sem_agendamento (follow-up 1º/3º/7º dia, `20261210000001`), nps; invisível: falta_deteccao (sempre ativa, constraint `automations_falta_deteccao_sempre_ativa`). Personalizada (C.1). email_marketing (C.2). Kinds legados no CHECK sem processador/card: `falta`, `reativacao`, `aniversario` (**código morto provável**).
- **Segurança**: funções de claim revogadas para anon/authenticated e liberadas a service_role (verificado nas migrations). Sessão não apaga `automations` (policy restritiva); `kind` imutável; limites 20 ligadas/3 passos (trigger P0001).
- **Estado**: implementado e bem testado: `integration/maquinas*.test.ts`, `lembrete`, `confirmacao`, `encerramento`, `falta-deteccao`, `follow-up*`, `nps`, `automacoes-*`, `envio-estados`, `maquinas-stop-cooldown`, `maquinas-aniversario`, `maquinas-canal-por-passo`, `automation-runs-indice-processando`; unit `maquinas-motor`, `envio-motor`, `machine-stop`, `follow-up-motor`, `horario-*`.

#### 7.2 Achado A4: máquinas personalizadas ignoram o WhatsApp não oficial (gateway) [PROVADO]
- `MACHINE_CHANNELS = ["whatsapp"]` (`src/lib/maquinas-rules.ts:18`); `channelReady` compara `kind === "whatsapp"` (`:242`); `toggleAutomation` bloqueia ligar sem canal `whatsapp` conectado (`maquinas/actions.ts`); o motor (`automations.ts:processCustom`, trecho "Alcance no canal") exige `contact_identities.channel_kind = 'whatsapp'` e conversa com `channels.kind = 'whatsapp'`.
- O canal `whatsapp_gateway` (via do piloto, F12/F44/F50) tem identidades e conversas com `kind = 'whatsapp_gateway'`. Resultado: quem usa **só** o gateway não consegue ligar máquina personalizada, e se o fizer, todas as execuções saem `pulado` ("Cliente ainda não conversou pelo WhatsApp"). `CHANNEL_DELIVERY` (`automacoes-board.ts`) também não tem `whatsapp_gateway`; `maquinas-ui.ts` acessa `CHANNEL_DELIVERY[kind].note` só para kinds de `MACHINE_CHANNELS`. Nenhum teste de máquinas cita `whatsapp_gateway` (grep vazio).
- As máquinas de **sistema** (confirmação/lembrete) usam `latestDeliverableConversation` (todos os `ADAPTERS`), por isso funcionam no gateway (provado em produção, F12).
- **A6**: `processMessage` e `mensagem-ia` tratam janela 24h só para `kind === "whatsapp"`; `automacoes-board.ts` ainda diz instagram "não envia mensagens automáticas" (F41 Instagram Direct existe em código, não validado).

#### 7.3 Limitações/pendências registradas (docs/FALTA.md, FASE_C)
- F05 (modelos aprovados Meta fora da janela): aberto por decisão do dono; fora da janela o resultado é `fora_da_janela` (F05b em andamento, migration `20261205000005_envio_estados.sql` aplicada).
- F10 (nova tentativa): parcial; automations e e-mail têm; `mensagem-ia` não.
- C.3: `anchor: horario_agendamento` e "tetos adicionais" não feitos. Fase D (gatilhos `integracao.*`/Naya Connect) é **planejada**, sem código no escopo auditado.
- Dependência de ambiente: `CRON_SECRET`; URL do `pg_cron` em dois lugares (Supabase local no Docker já causou 401 recorrentes, ver FALTA "Feito").
- `docs/FASE_C_MAQUINAS_PERSONALIZADAS.md` ainda diz "canais: WhatsApp, Telegram e E-mail" no desenho original (com nota de atualização).

---

### 8. Equipe, usuários, convites

- **Chat da equipe** (`/c/[slug]/equipe`): `equipe/page.tsx`, `equipe/actions.ts` (`sendTeamMessage`, `markRead`, `deleteTeamMessage`, `createRoom`, `deleteRoom`), componentes `team-chat.tsx`, `team-chat-menu.tsx`; tabelas `team_messages`, `team_reads`, `team_rooms`, `departments` (`20261005000001_chat_equipe.sql`, `20261006000001_conversas_equipe.sql`). Sem `has_perm` nas actions: confia na RLS (quem não faz parte do grupo não grava; só dono/gerente cria grupo, conforme a mensagem de erro). Teste: apenas `integration/travas.test.ts`/`f03-privilegios-funcoes.test.ts` e snapshot; **sem teste funcional do chat**.
- **Usuários e permissões** (`configuracoes/usuarios`, não em `equipe`): `configuracoes/usuarios/actions.ts` com gate `equipe`: perfis (`roles`), usuários (`members`), convite por e-mail (`inviteByEmail`: se o e-mail já tem login global, adiciona direto sem confirmação da pessoa; senão `inviteUserByEmail`; se falhar, gera link), links de convite (`invites`), setores, redefinição de senha.
- **Convite por link** (`src/app/convite/[token]`): `signUpWithInvite` cria o usuário com `email_confirm: true` (sem verificação do e-mail) e `join` insere o membro e depois faz `uses: inv.uses + 1` (leitura e escrita separadas).
- **Achados [PROVADO]**:
  - A2 (permissão `equipe` ≈ dono), ver §0.
  - `join()` não é atômico: dois usos simultâneos do mesmo link `max_uses=1` podem ambos entrar.
  - `inviteByEmail` usa `admin.auth.admin.listUsers({ perPage: 1000 })` e procura só nessa página: com mais de 1000 usuários globais o login existente não seria achado (cai no `inviteUserByEmail`, que erra, e vira link). Mensagens diferentes ("já tinha login" × "convite enviado") permitem a quem tem `equipe` descobrir se um e-mail existe na plataforma (enumeração leve).
  - Sem testes de convite/`members` além do isolamento e `convite-janela` (que é do NPS, não de convite de usuário).
- **Estado**: implementado.

---

### 9. Primeiros passos e Painel inicial

- **Primeiros passos** (`primeiros-passos/page.tsx`, `src/lib/onboarding.ts`, `components/onboarding-slot.tsx`): 11 passos calculados por contagens (empresa, serviços ≥ 3, profissionais, Cérebro ≥ 60%, kit da marca, resumo diário, equipe, Google, agendamento online, IA, canal). Visível no menu e no slot só para quem tem `configuracoes`, **mas a página não tem gate**. Calculado com a RLS de quem abre (o passo "IA" sai sempre "não feito" para quem não tem `configuracoes`, pois `ai_settings` é restrito). Redirecionamento após criar empresa (`painel/actions.ts:createCompany` > `/c/<slug>/primeiros-passos`). **Sem teste** (grep `getOnboarding` vazio). Estado: implementado.
- **Dashboard** (`c/[slug]/page.tsx`): chama `panelCompare`, `serviceDashboard`, `messageHeatmap`, `afterHours`, `replyLayers`, `waitingReply`, `closeReasons`, `alerts`, `npsReport` (`src/lib/metrics.ts`) > RPCs SQL; "nenhuma tela calcula métrica" respeitado. Não exibe faturamento/ticket (grep vazio). Sem gate de permissão (A1). Estado: implementado.
- **Painel Naya** (`src/app/painel/page.tsx`, `staff-dashboard.tsx`, `actions.ts`): para `is_staff()`: `staff_overview` (SQL só retorna dados se `is_staff()`, `20261213000002_cost_owner.sql:37`); quem é de uma empresa só vai direto para ela; `createCompany` exige `isStaff()` (e o banco também). Estado: implementado.

---

### 10. Métricas (funções SQL)

- Fonte: `docs/METRICAS.md`; `src/lib/metrics.ts` só chama RPC e formata. Funções: `panel_summary`, `panel_compare`, `waiting_reply`, `talk_today`, `brain_maturity`, `ai_spend_today`, `contact_summary`, `contact_profile`, `contact_journey`, `nps_report` (várias revisões; a última `20261113000001_nps_report_rls_por_chamada.sql`), `service_dashboard`, `message_heatmap`, `after_hours`, `reply_layers`, `alerts` (`20261022000001`), `close_reasons_report`, `staff_overview`, `report_*`, `referral_*`, `automation_stats`, visão `contact_crm`.
- Todas `security invoker` (RLS de quem chama), mais `staff_overview` (checagem `is_staff()`). Testes: `tests/integration/metricas.test.ts` (inclui isolamento). Documento diz que "Vendas e faturamento" ainda existem em `panel_summary` (SQL), embora nenhuma tela mostre. `ads_return` segue no banco sem chamadas (F25).
- Limite [PROVADO]: leitura de métricas = `can_access` (qualquer membro), coerente com A1.

---

### 11. Command-bar ("Peça para a Naya") e busca

- **Não existe busca global** em `command-bar.tsx`. O componente (`src/components/command-bar.tsx`, usado em `c/[slug]/layout.tsx`) envia texto/voz (Web Speech API) para a action `askAssistant` (`c/[slug]/assistant-actions.ts`) que roda `runCommand` (`src/lib/assistant.ts` + `assistant-parse.ts`: intenções por regex: abrir tela, agenda do dia, horários livres, esperando resposta, faltas, aniversários, resumo, agendar/desmarcar). Se não entender e a IA da barra estiver ligada (`ai_settings.assistant_ai`) e dentro do teto, `runAssistantAI` (`assistant-ai.ts`) usa ferramentas com `perm` por ferramenta; ações de escrita viram **ações pendentes** confirmadas pelo botão `confirmAssistantAction` (`applyAction`, reconferindo empresa e permissão de quem clicou; `pending-actions.ts` reivindica de forma atômica).
- Busca de contato dentro da barra: `ilike('%nome%')` sem `merged_into` (já filtrado) e com `client_id` explícito. Escrita (agendar/desmarcar) depende da RLS/`change_appointment` (`agenda`). Qualquer membro vê a barra (sem gate de módulo), leitura por `can_access` (A1).
- Testes: `unit/assistente.test.ts` (só parse), `unit/pending-actions.test.ts`, `integration/pending-actions.test.ts`. Sem teste de `runCommand` completo.
- Outras buscas: busca da lista de Contatos por nome/telefone (`contact-filter.ts`), `contact-search-field.tsx`/`contact-picker.tsx`; busca híbrida do Cérebro (`busca.test.ts`) é do domínio do Cérebro.

---

### 12. Mapa de rotas/APIs/jobs do domínio

| Rota/job | Auth | Observação |
|---|---|---|
| `POST /api/cron/automations` | `CRON_SECRET` | motor de máquinas + e-mail + reprocesso de entrada + saúde do gateway; heartbeat |
| `POST /api/cron/mensagem-ia` | `CRON_SECRET` | fila `crm_tasks` (Radar e campanhas); sem heartbeat |
| `POST /api/cron/resumo-diario` | `CRON_SECRET` | resumo por e-mail; sem heartbeat |
| `POST /api/cron/limpeza-fotos` | `CRON_SECRET` | fotos órfãs de artes; `?dry=1` |
| `GET /arte/[id]?f&t` | HMAC (pública) | PNG da arte, sem expiração |
| `GET /c/[slug]/campanhas/artes/imagem` | sessão + `campanhas` | prévia/baixar PNG |
| `GET /c/[slug]/contatos/modelo` | sessão + `clientes` | modelo CSV |
| `POST /c/[slug]/exportar/contatos`, `GET /c/[slug]/exportar`, `GET /c/[slug]/relatorios/exportar` | sessão + módulo + `exportar_dados` + auditoria | |
| `POST /api/email/descadastro`, `GET/POST /sair-email/[id]` | HMAC (pública) | |
| `POST /api/email/resend-webhook` | assinatura Svix | cross-empresa por desenho |
| `GET /convite/[token]` | token 128 bits (pública) | cadastro por link |
| pg_cron | n/a | `automations-worker`, `mensagem-ia-worker`, `resumo-diario-worker` (hora), `limpeza-fotos-artes` (06:30), `maquinas-aniversarios` (hora, :05), `limpeza-historico-cron` (07:15 UTC). FALTA.md fala em "4 jobs": hoje são 6 |

---

### 13. Divergências entre documentos e código [PROVADO]

1. `CLAUDE.md` diz "o último hoje é 20261205000005; a próxima é 20261205000006", mas existem 101 migrations e a última é `20261214000003_automation_runs_processando_idx.sql`, com `20261205000006..11` já usadas. Seguir o CLAUDE.md levaria a número duplicado.
2. `docs/FALTA.md` "cron do Supabase com 4 jobs" vs 6 jobs nas migrations (§12).
3. `docs/FASE_C2_EMAIL_MARKETING.md` ("implementada localmente, sem db push; bounce/spam pendente") vs FALTA F20/F21 em produção.
4. `docs/FASE_C_MAQUINAS_PERSONALIZADAS.md` desenho original cita Telegram como canal; Telegram foi encerrado (nota de atualização existe, mas o texto principal ainda cita).
5. `docs/ROADMAP_CRIADOR_DE_ARTES.md`: análise antiga (nota de topo corrige).
6. Telegram ainda aparece em `radar/page.tsx:20` e em `CHANNEL_DELIVERY`/textos; `whatsapp_gateway` não aparece onde máquinas decidem canal (A4).
7. Título "Recomendações do Cérebro da IA" no Radar descreve regras fixas.

---

### 14. Lista priorizada do que merece atenção (resumo do auditor)

| # | Item | Tipo | Gravidade sugerida |
|---|---|---|---|
| 1 | A4: máquinas personalizadas só para WhatsApp oficial, gateway ignorado | funcional | alta (bloqueia a via do piloto) |
| 2 | A1: Contatos (lista/ficha), Dashboard e Primeiros passos sem gate; leitura RLS por empresa, não por módulo | permissão | média/alta (decidir se é intencional) |
| 3 | A2: `equipe` ≈ dono; sem proteção do perfil Dono | permissão | média |
| 4 | A3: foto da arte aceita qualquer URL http(s); servidor busca | segurança | média (**[HIPÓTESE]** de exploração) |
| 5 | `mensagem-ia` (Radar/Campanhas) sem nova tentativa, sem marca de envio incerto, sem heartbeat; campanha nunca "concluída"; público corta em 2000; duplicidade possível | confiabilidade | média |
| 6 | `consent_at` gravado automaticamente em cadastro manual/importação | LGPD | média ( jurídico) |
| 7 | Convite por link: uso não atômico, `email_confirm:true`, enumeração de e-mail em `inviteByEmail`, `listUsers` 1000 | segurança | baixa/média |
| 8 | Testes ausentes: chat da equipe, convites, onboarding, atas, `generateReport`, `dispatchCampaign`, limpeza de fotos (remoção), `runCommand` | cobertura | média |
| 9 | Docs/CLAUDE.md desatualizados (numeração de migrations, jobs, FASE_C2) | documentação | baixa (mas induz erro de migration) |

## Anexo D: Tenant, RLS, permissões, jobs, planos e navegação


Repositório: `/Users/home/naya-indice`. Nada foi alterado, nenhum banco/rede tocado. Legenda: **[C]** comprovado no código/migration lido; **[H]** hipótese ou ponto a confirmar em produção.

### 0. Resposta curta ao ponto mais importante (item 4)

**Não existe estrutura de módulos comerciais, feature flags ou entitlements.** [C] Buscas por `feature flag`, `entitlement`, `plan_limit`, `suspens*`, `trial_ends`, `módulo habilitado` em `src/`, `supabase/migrations/`, `docs/`, `PLANO_NAYA.md`, `NAYA_CONNECT.md` não acharam nada que gere restrição de funcionalidade. O que existe e parece (mas não é) direito comercial:

| Coisa | Onde | O que realmente faz | Natureza |
|---|---|---|---|
| `clients.plan` ('teste','essencial','completo', default 'teste') | `20260927000001_base.sql:17`; `src/lib/data.ts` (`Client.plan`) | **Só rótulo.** Lido em `assinatura/page.tsx` (selo + texto), `painel/staff-dashboard.tsx` (pílula) e no SQL `staff_overview` (conta "pagantes" = `plan<>'teste'`, "em teste" = `plan='teste'`). Definido na criação da empresa (`painel/actions.ts: createCompany`). **Nenhuma tela, action, API ou worker consulta `plan` para liberar/bloquear nada.** Não há UI para trocar o plano depois (só SQL/staff direto; RLS `clients` só permite `for all` à equipe Naya). | Rótulo comercial sem efeito |
| `clients.demo` | base; usado em `layout.tsx` (faixa "Empresa de exemplo"), `lib/mcp-auth.ts:16` e `conectores/actions.ts:21` (**MCP só vale para empresa demo**, hoje o único "gate de funcionalidade" por empresa), `daily-summary-sender.ts:66` (resumo diário só para `demo=false`) | Flag de ambiente de demonstração, não comercial | Gate técnico/rollout por empresa (o único existente) |
| `clients.daily_ai_budget_cents` (default 200) + `set_ai_budget` RPC + `ai_spend_today` | base; `src/lib/ai-budget.ts` (`budgetBlock`: 0 = IA desligada, falha ao ler = IA não responde) | Teto diário de gasto de IA por empresa; ao atingir só FAQ + aviso | Única "cota" real por empresa (limite de custo, não de plano) |
| Cota de e-mail global | `email_quota_usage`, RPC `reserve_email_quota/release_email_quota` (`20261213000001`), `src/lib/email-quota-rules.ts` (envs `EMAIL_GLOBAL_DAILY_LIMIT` etc., default 100/dia, 3000/mês) | Cota **da plataforma inteira** (Resend Free), não por empresa/plano | Limite de infraestrutura |
| `PLANO_NAYA.md` §7 | linhas ~270-273 | Texto de intenção: Essencial = WhatsApp+site, Cérebro, FAQ; Completo = todos canais, agenda, follow-ups, resumo diário; franquia de conversas. **Nada implementado.** | Planejamento |

Não existem: trial com data de fim, status de empresa (suspensa/arquivada/inativa em `clients`), franquia de conversas/mensagens, cobrança, fatura, tabela de planos, tabela de módulos por empresa. `assinatura/page.tsx` é informativo ("Sem cobrança durante o piloto"). Existe `archived_at` apenas em `automations` (máquinas), não em empresas.

#### Diferenciação (três camadas, hoje só duas existem)
1. **Habilitação técnica (existe, por empresa/canal/recurso):** `channels.active` + `channels.status='conectado'` (webhooks e entrega só usam canal ativo e conectado: `webhooks/whatsapp/route.ts:37`, `inbound-retry.ts:33`); `automations.active` / `archived_at` (processadores abortam com "Máquina desligada."); `client_settings.booking_enabled` (agenda online `/agendar`), `weather_enabled`, `lead_email_enabled`, `deposit_enabled`; `ai_settings.menu_enabled`, `reply_mode`, `suggestion_mode`, `voice_reply`, `chat_provider` ('sistema'/própria chave), `own_key`; `daily_ai_budget_cents`; `clients.demo` (MCP); `notification_targets.daily_summary`; opt-outs por contato (`opted_out_at`, `email_opted_out_at`).
2. **Permissão de usuário (existe, granular por área):** seção 3.
3. **Direito comercial (NÃO existe):** nada liga plano/contrato a módulo. Todo usuário com a permissão da área usa o módulo, independente de `clients.plan`.

Consequência para a evolução: o único ponto único de extensão natural é combinar (a) uma nova estrutura por empresa (ex.: tabela de módulos/entitlements) com (b) `LINKS` em `src/components/client-nav.tsx`, `AREAS` em `src/lib/nav-areas.ts`, o layout de cada área e as policies RLS/actions; hoje nenhum desses lê plano. [H]

### 1. Como o tenant é identificado e aplicado

| Camada | Mecanismo [C] | Evidência |
|---|---|---|
| Sessão | Supabase Auth via cookies (`@supabase/ssr`). `proxy.ts` renova sessão e redireciona anônimo para `/login`, exceto `PUBLIC_PATHS`. Só `auth.getClaims()` (não consulta tenant). | `src/proxy.ts` |
| Rota de empresa | `/c/[slug]/...`. `getClientBySlug(slug)` usa o cliente Supabase **de sessão** (anon key + JWT): a RLS de `clients` ("ver empresa" = `can_access(id)`) só devolve a empresa se a pessoa é membro ou equipe Naya; senão `notFound()`. O `client.id` resultante é injetado nas queries (`.eq("client_id", client.id)`) como defesa em profundidade. | `src/lib/data.ts` |
| Permissões | `realPerms` → RPC `my_perms(target)` (equipe Naya = `['*']`; dono = `['*']`; senão `roles.perms`). `viewAs` (cookie `naya_ver_como`) troca só o que aparece (menus), só para quem tem `*`. `hasPerm(perms, p)`. | `src/lib/data.ts`, `view-as-actions.ts` |
| Equipe Naya | tabela `naya_staff(user_id)`; `is_staff()` SECURITY DEFINER; `can_access`/`has_perm`/`my_perms` incluem `is_staff()`. Equipe vê **todas** as empresas (policy "equipe naya gerencia empresas"). | `20260927000001_base.sql:60-90` |
| Server actions | Padrão: resolver a empresa por slug com cliente de sessão (RLS), checar permissão (`has_perm`/`my_perms` RPC ou `hasPerm`), e só então (quando preciso) `createAdminClient()` filtrando por `client_id`. Ex.: `configuracoes/actions.ts: context()`, `cerebro/actions.ts` (`has_perm cerebro`), `usuarios/actions.ts` (`equipe`), `actions.ts` (`excluir_contatos`, `agenda`, `radar`). | arquivos citados |
| Service role | `src/lib/supabase/admin.ts` (`server-only`, `assertSafeBackend` F18). Usado em 45 módulos de `src/lib` e ~37 arquivos de `src/app` (webhooks, crons, páginas públicas por token, gateway, exportação/log, MCP). Regra do projeto: sempre filtrar por `client_id` vindo do servidor (CLAUDE.md "Segurança"). | `grep createAdminClient` |
| Trava de ambiente | `checkBackend()` (F18) bloqueia Preview/Dev apontando para banco remoto não liberado (503). | `src/lib/env-guard.ts`, `proxy.ts` |
| FKs de tenant | `add_tenant_keys()` cria `unique(client_id,id)` e FKs compostas `(client_id, x_id)` automaticamente: filho não aponta para pai de outra empresa. | `20260927000001_base.sql:~515-533` |

Observações:
- [C] `proxy.ts` não verifica pertencimento à empresa (só login). A barreira de tenant é RLS + `getClientBySlug`. Um logado sem acesso à empresa recebe 404 (RLS esconde).
- [C] Matcher do proxy exclui `api/webhooks`, `api/cron`, `api/mcp` (autenticam por segredo/assinatura/token). `/api/health/{db,worker,backup,gateway-backup}` retornam antes de montar o Supabase.

### 2. RLS

#### 2.1 Padrão
- [C] **Toda tabela criada nas migrations tem `enable row level security`** (90 tabelas detectadas por regex `create table`; todas com `alter table ... enable row level security`). `revoke all on public.secrets from anon, authenticated`.
- Padrão original (base): `do $$ ... for t in (tabela, perm)` cria duas policies: **"ver"** `using (can_access(client_id))` (qualquer membro lê) e **"alterar"** `for all using/with check (has_perm(client_id, '<perm>'))`. Mapa (base): channels/client_settings/integrations → `configuracoes`; professionals/offerings/professional_offerings → `catalogo`; brain_items/documents/pending → `cerebro`; ads → `relatorios`; contacts/identities/memory/sales/nps_responses → `clientes`; conversations/messages → `conversas`; appointments → `agenda`; message_templates/automations → `automacoes`. referral_*/content_arts/content_copies → `campanhas` (leitura também por `campanhas`, não por qualquer membro). roles/members/invites → `equipe` (members: leitura própria ou `can_access`).
- Só leitura pelo painel (escrita pelo servidor): brain_chunks, brain_history, automation_runs (`can_access`), ai_usage e ai_settings(ver) → `has_perm configuracoes`.
- **"rls_barata"** (`20261117/18/19..._rls_barata_lote1/2/3.sql`): reescreve as policies para não chamar `has_perm/can_access` por linha. Cria `access_clients()` e `perm_clients(perm)` (SECURITY DEFINER, `set search_path=public`) e as policies passam a `(select is_staff()) or client_id = any(array(select perm_clients('x')))` (InitPlan: uma avaliação por consulta). Semântica idêntica; teste `tests/integration/rls-visibilidade.test.ts` guarda a matriz. Migrations posteriores já nascem nesse formato (ex.: `export_log`, `tags`, `contact_resolution_log`).
- Políticas especiais: `crm_tasks` tem policy extra `campanha: ver` (`campaign_id not null` e `has_perm campanhas`); `pending_actions`: ver/decidir por `agenda`; `mcp_tokens`: "ver conexões"/"revogar conexões" (escrita só service_role); `export_log`: ver por `configuracoes`; `contact_deletion_log`/`questionnaire_answers`: ver por permissão própria (questionários com `questionarios_respostas`).

#### 2.2 Tabelas sem política para o painel (service_role apenas) [C]
| Tabela | Evidência | Escopo |
|---|---|---|
| `secrets` | base: "nenhuma regra = ninguém do painel lê"; `revoke all` | por `client_id` |
| `inbound_failures` | `20261212000001` ("RLS ligada e nenhuma policy"); tenant em `...0002` | por `client_id` |
| `email_quota_usage` | `20261213000001` | **global, sem `client_id`** |
| `worker_heartbeats` | `20261205000011` | **global, sem `client_id`** (linhas: `automations`, `backup`, `gateway_backup`) |
| `naya_staff` | policy só "equipe naya se vê" (`user_id=auth.uid()`) | global (lista da equipe) |
| `clients` | sem `client_id` por ser a própria tabela; ver = `can_access(id)`, escrita só `is_staff()` | |
Também escrita só pelo servidor (têm policy de leitura): `ai_usage`, `speech_usage`, `translation_usage`, `automation_runs`, `brain_chunks`, `brain_history`, `booking_holds` (ver `agenda`), `daily_summary_log`, `contact_deletion_log`, `gateway_instances`, `questionnaire_answers`.
Pendência já anotada em `docs/auditoria-funcoes-security-definer.md` item 3: confirmar com o dono que "RLS sem policy" é intencional (a leitura do código confirma que é).

#### 2.3 Funções SECURITY DEFINER
- Fonte: `docs/auditoria-funcoes-security-definer.md` (19/10/2026, somente leitura) + migrations `20261205000008_f03_revoke_funcoes.sql` e `...09_f03_revoke_rls_funcoes.sql`. ~131 funções em `public`; ~120 ocorrências de `security definer` nas migrations.
- 25 expostas a `authenticated`: `access_clients, can_access, can_see_room, contacts_tag_apply, create_required_pendencies, delete_contact, has_perm, is_staff, merge_contacts, merge_contacts_preview, my_name, my_perms, nps_report, perm_clients, publish_questionnaire_draft, set_ai_budget, set_contact_tags, tag_archive, tag_create, tag_delete, tag_merge, tag_update, tags_overview, update_client_details, update_client_profile`. Todas com `search_path=public`, nenhuma executável por `anon`; permissão checada no corpo via `auth.uid()` (`has_perm`, `can_access`, `tag_check`). Mapa: `delete_contact`→`excluir_contatos`; `merge_contacts`→`clientes`; `set_ai_budget`/`update_client_*`→`configuracoes`; `publish_questionnaire_draft`→`questionarios`.
- Funções do worker: `claim_automation_runs`, `claim_crm_tasks`, `claim_daily_summary`, `claim_email_marketing_runs`, `reserve_email_quota`: `revoke ... from public, anon, authenticated; grant ... to service_role`; **atravessam empresas de propósito** (lote global, `for update skip locked`).
- Funções de cron SQL puro: `custom_machines_birthdays(timestamptz)` com `revoke ... from public, anon, authenticated`.
- [C] Pendências baixas já registradas: 10 funções (gatilhos/auxiliares) sem `search_path` fixo, não-definer; proteção de senha vazada do Auth desligada; 230 avisos de policies permissivas múltiplas (desempenho).
- [H] Não reexecutei a auditoria no catálogo (sem acesso a banco); estado de produção = o descrito no doc de 19/10.

### 3. Papéis e permissões

#### 3.1 Definição [C]
- Tabelas `roles (client_id, name, perms text[], is_owner, description)`, `members (client_id, user_id, role_id, name, email)`, `invites (token, role_id, max_uses, uses, expires_at, active)`.
- Catálogo único em `src/lib/profiles.ts`: `PERMISSIONS` (17 chaves): `conversas, radar, agenda, clientes, nps, questionarios, questionarios_respostas, campanhas, relatorios, cerebro, catalogo, automacoes, conectores, configuracoes, equipe, exportar_dados, excluir_contatos`. `PERM_GROUPS` (Atendimento / Marketing e resultados / Gestão), `PROFILE_PRESETS` (Gerente, Atendente, Recepção, Profissional, Marketing). Empresa nova ganha perfis Dono (`is_owner`), Gerente, Atendente, Recepção (`clients_defaults()` trigger). Dono e equipe Naya = `*`.
- Sem granularidade por canal, por unidade ou por ação (só por área/chave). Permissões "sensíveis" ficam fora do preset Gerente: `equipe`, `questionarios_respostas`, `exportar_dados`, `excluir_contatos`.
- Convites: `/convite/[token]` (público, token de 32 hex, valida ativo/expiração/usos; cria o `members` com `role_id` do convite via admin). Gestão em `configuracoes/usuarios` (permissão `equipe`).
- "Ver como": cookie, só visual.

#### 3.2 Onde é checado
| Local | Como |
|---|---|
| Menu | `LINKS[].perm` em `client-nav.tsx` e `AREAS[].items[].perm` em `nav-areas.ts` (`hasAny`) escondem itens; busca do menu também filtra por perm. |
| Layouts de área | Bloqueiam com `NoAccess`: `configuracoes/layout.tsx` (`configuracoes`; "Usuários" exige `equipe`), `campanhas/layout.tsx` (`campanhas`), `relatorios/layout.tsx` (`relatorios`). `cerebro/layout.tsx` **não bloqueia leitura** (qualquer membro consulta/testa o Cérebro; edição exige `cerebro`). `nps`, `radar`, `contatos` layouts só montam o menu; "cada página continua conferindo a permissão". |
| Páginas | Quase todas chamam `hasPerm(...)`/`NoAccess`. Páginas sem `hasPerm` no próprio arquivo cobertas por layout: `campanhas/*` e `configuracoes/*` (layout). Redirects puros: `atendimento`, `maquinas/nova`, `maquinas/email-marketing`, `configuracoes/conectores`. |
| Actions | Resolve empresa pela sessão + `has_perm`/`my_perms`; o restante depende de RLS do cliente de sessão (comentário em `maquinas/actions.ts`: "Permissão automacoes; o banco também confere via RLS"). Exportações: `exportGate()` (`lib/export-access.ts`) exige permissão da tela **e** `exportar_dados`, e grava `export_log` (sem log, não entrega). |
| API | `gateway/[channelId]/qr|status` → `authorizeGatewayChannel` (sessão, canal via RLS, `configuracoes`). `instagram/connect|callback` → sessão + `state` assinado e mesmo usuário. MCP → ver 6. |

#### 3.3 Achados
- [C] **Páginas ou actions sem checagem explícita:** não encontrei página de dados sem checagem (própria, de layout ou por RLS). Páginas sem `hasPerm` literal (`c/[slug]/page.tsx` = Dashboard, `configuracoes/*`, `campanhas/*`, `cerebro/documentos`) estão cobertas por layout ou mostram dados já filtrados por RLS. `c/[slug]/page.tsx` (Dashboard) não tem `perm` no menu (todo membro vê o Dashboard; os números vêm por RPC/RLS); [H] confirmar se algum cartão do Dashboard expõe métrica de área para a qual o perfil não tem permissão.
- [C] **Actions que dependem só de RLS** (sem `hasPerm` no código): `maquinas/actions.ts`, `relatorios/actions.ts`, `contatos/etiquetas`, `campanhas/*` etc. A RLS cobre (policies por permissão). Risco só onde a action usa `createAdminClient` sem checar: as que usam admin (`actions.ts` `excluir_contatos`, `cerebro`, `configuracoes`, `usuarios`, `questionarios`, `nps/respostas`) checam antes.
- [H] **Escalonamento por `equipe`:** policies "gerenciar perfis"/"gerenciar equipe" são `for all ... has_perm(equipe)` e não há trigger protegendo `roles.is_owner` ou `members.role_id`. Quem tem `equipe` pode, por chamada direta à API do Supabase (fora da UI, que só filtra `is_owner=false`), criar/atribuir papel dono. Em prática `equipe` ≈ administrador; é uma decisão de modelo, mas a UI sugere o contrário.
- [C/H] **Rota pública `/p/[token]` fora do `PUBLIC_PATHS`:** `proxy.ts` lista `/pesquisa`, `/q/`, `/agendar`, `/indicacao`... mas **não `/p/`**; a página `p/[token]/page.tsx` se descreve como "Sem login, mobile-first" e os links de pesquisa são `${site}/p/${token}` (`automations.ts:347`). Pelo código do proxy, visitante anônimo seria redirecionado a `/login`. Confirmar em produção (pode haver teste/regra externa); se confirmado, é bug funcional das pesquisas personalizadas.
- [C] **Cérebro em leitura aberta** a qualquer membro e `ai_usage`/`ai_settings` só para `configuracoes` (ok).

### 4. Painel da equipe Naya e plataforma vs empresa
- `/painel` (`src/app/painel/page.tsx`): `isStaff()` (RPC `is_staff`) → mostra `StaffDashboard` com `staffOverview` = RPC `staff_overview(date_from,date_to)` (SQL; `where public.is_staff()`; totais: empresas, pagantes/teste, mensagens, `platform_cost_micros`). Não-equipe com 1 empresa é redirecionada para `/c/<slug>`; com várias, lista para escolher; com nenhuma: "acesso não liberado".
- "Custo da Naya (vetores, voz e tradução)": KPI em `staff-dashboard.tsx:50`; cálculo `src/lib/platform-cost.ts`; `ai_usage.cost_owner` ('company'|'platform'; embeddings = platform; `ai_spend_today` soma só 'company'), `speech_usage`/`translation_usage` sempre plataforma (`20261213000002_cost_owner.sql`, D0 do CLAUDE.md).
- Criação de empresa: `painel/actions.ts: createCompany` (só staff; RLS também); define `plan` e `segment`; redireciona para `primeiros-passos`.
- Entrada da equipe numa empresa: layout mostra "Painel Naya (todas as empresas)" e role "Equipe Naya"; `myPerms` retorna `*`.
- Assinatura: `c/[slug]/assinatura/page.tsx` (perm `configuracoes`), puramente informativa (ver 0).
- Plataforma vs empresa: IA de chat usa **chave da empresa** (`secrets` owner_kind 'ai'), paga pela empresa; embeddings/voz/tradução usam chave da plataforma. E-mail via Resend global (cota global). Sem faturamento: CLAUDE.md "Vendas ficam fora".

### 5. Jobs

Agendador: **pg_cron + pg_net** no Supabase. Cada job HTTP chama a Vercel (`https://app.naya.ia.br/api/cron/...`; URL migrada de `naya-liard.vercel.app` pela `20261204000001_cron_dominio_proprio.sql`, que reescreve `cron.job.command`) com `Authorization: Bearer <vault.decrypted_secret 'automations_cron_secret'>`; a rota compara com `CRON_SECRET` em tempo constante (`timingSafeEqual`), 401 se faltar. `vercel.json` não tem crons. GitHub Actions: `backup.yml` (diário 06:17 UTC; grava heartbeat `backup`). Deploy de `main` por git está desligado (`vercel.json`).

| Job (pg_cron) | Migration / agenda | Rota / função | O que faz | Módulo | Tenant | service_role | Filtra `client_id` |
|---|---|---|---|---|---|---|---|
| `automations-worker` | `20261031000001`, `*/5 * * * *` | `POST /api/cron/automations` → `processDueAutomations` + `startDueExecutions` + `processEmailMarketing` + `retryParkedInbound` + `checkGatewayConnections` + `observeGatewayBackup` + heartbeat | Processa `automation_runs` (lembrete, confirmação, falta, encerramento, NPS/pesquisa, follow-up, máquinas personalizadas, e-mail marketing); reprocessa `inbound_failures`; confere gateway WhatsApp não oficial e backup do gateway | Máquinas, Agenda, NPS, Pesquisas, E-mail Marketing, Conversas/Canais, Gateway | **Global**: `claim_automation_runs(batch 20)` pega vencidas de todas as empresas (reclaim de 'processando' > 10 min); depois cada tarefa usa o `run.client_id` da própria linha | Sim | Sim, por linha (`.eq("client_id", run.client_id)` em `automations.ts`); `inbound-retry.ts` usa `channels ... .eq("client_id", row.client_id)` |
| `resumo-diario-worker` | `20261108000001`, `0 * * * *` | `POST /api/cron/resumo-diario` → `processDueDailySummaries` (`daily-summary-sender.ts`) | Envia e-mail do resumo no `summary_hour` de cada empresa; `claim_daily_summary(client,day)` evita duplicar | Resumo diário (Configurações) | Global: itera `clients` com `demo=false` + `client_settings.summary_hour` e destinatários `notification_targets` (daily_summary) | Sim | Sim (por empresa na iteração) |
| `mensagem-ia-worker` | `20261110000001`, `*/5 * * * *` | `POST /api/cron/mensagem-ia` → `processDueMensagemIa` | Fila `crm_tasks` (`claim_crm_tasks`): envia mensagens da IA do Radar/campanhas; respeita opt-out, horário silencioso, janela | Radar, Campanhas | Global; `task.client_id` por linha | Sim | Em geral sim. Nota [C]: `mensagem-ia.ts:55` consulta `contacts` só por `id` (sem `client_id`); id vem da própria tarefa, risco baixo, mas foge da regra do projeto |
| `limpeza-fotos-artes` | `20261122000001`, `30 6 * * *` | `POST /api/cron/limpeza-fotos` (`?dry=1` só lista) → `cleanupArtPhotos` | Apaga fotos temporárias do Criador de artes | Marketing/Artes (Storage) | Global | Sim | Por arquivo/empresa na própria rotina (não aprofundei) |
| `maquinas-aniversarios` | `20261209000001`, `5 * * * *` | SQL `custom_machines_birthdays()` (sem HTTP/segredo) | Cria `automation_runs` de aniversário via `custom_machines_spawn` | Máquinas | Por empresa dentro da função (loop por empresa/contato; erro por empresa isolado com `raise warning`) | Roda como postgres (cron); função revoked de roles de app | Sim (loop por `co.client_id`) |
| `limpeza-historico-cron` | `20261213000004`, `15 7 * * *` | SQL `delete from cron.job_run_details` > 7 dias | Higiene do histórico do pg_cron | Infra | Nenhum (sem tabelas da Naya) | postgres | n/a |
| Backup diário | `.github/workflows/backup.yml` 06:17 UTC | Actions → heartbeat `backup` em `worker_heartbeats` | Backup do Postgres | Infra | Global | Sim | n/a |

Gatilhos SQL que produzem trabalho (não são cron): `appointments_lembrete/_confirmacao/_falta_deteccao/_nps/_custom_machines`, `clients_*_automation` (cada empresa nova ganha as máquinas gerenciadas), `appointments_track`; todos inserem `automation_runs` com o `client_id` da linha.

Filas e estados:
- `automation_runs` status: agendado → processando → enviado/pulado/cancelado/falhou; trava `for update skip locked`; índice parcial (`20261214000003`). Cada processador reconfere `automation.active` (e `archived_at`) na hora do envio, opt-out do contato, horário silencioso e fuso da empresa.
- `inbound_failures`: mensagens recebidas que não gravaram; reprocesso com backoff (`inbound-retry.ts`), só service_role.
- `crm_tasks`, `daily_summary_log`, `email_marketing_executions`, `pending_actions` (aprovação de agendamento), `booking_holds` (reserva de horário público com expiração).
- Heartbeat: `heartbeatStart/Finish` (`lib/worker-heartbeat.ts`) grava `worker_heartbeats(worker='automations')`; `/api/health/worker` considera saudável conforme último ok e linhas atrasadas (`workerIsHealthy`).

Webhooks (entrada, fora do proxy; assinatura + dedupe pelo id externo):
| Rota | Autenticação | Resolução do tenant |
|---|---|---|
| `POST /api/webhooks/whatsapp` | HMAC `x-hub-signature-256` com `META_APP_SECRET` no corpo bruto; GET com `hub.verify_token` | `channels` por `kind='whatsapp'` + `external_id = phone_number_id` (`unique(kind, external_id)`), só `active` e `conectado`; `client_id` vem do canal |
| `POST /api/webhooks/instagram` | HMAC (`INSTAGRAM_APP_SECRET`/`META_APP_SECRET`) | `channels` por `kind='instagram'` + `external_id = accountId` |
| `POST /api/webhooks/gateway` | Cabeçalho `x-naya-gateway-secret` comparado ao segredo cifrado do canal (`secrets.webhook_secret`) | `gateway_instances (driver, instance_name)` → `channel_id`/`client_id` → canal; "nada do payload decide a empresa" |
| `POST /api/webhooks/gateway-ensaio/[channelId]` | Cabeçalho `x-naya-test` + config de ensaio | `channels` por `channelId` + `cfg.clientId`; só ensaio local |
| `POST /api/email/resend-webhook`, `GET /api/email/descadastro` | Públicos no proxy; assinatura Resend / token de descadastro (não aprofundei) | Pelo contato/token |

### 6. Endpoints de saúde, MCP, exportação e rotas públicas por token

| Endpoint | Autenticação | Tenant |
|---|---|---|
| `GET /api/health` | nenhuma, retorna `{ok:true}` | n/a |
| `/api/health/db` | nenhuma (pública para monitor), `rpc try_uuid` com admin | n/a (global), rate-limit/`Retry-After` |
| `/api/health/worker` | idem | lê `worker_heartbeats` e `automation_runs` (global, só existência de atraso) |
| `/api/health/backup`, `/api/health/gateway-backup` | idem | `worker_heartbeats` global |
| `POST /api/mcp/[token]` | Token secreto na URL `ny_[0-9a-f]{48}`, guardado como SHA-256 em `mcp_tokens`; `authorize()` | `mcp_tokens.client_id`; **só empresas `demo=true`** (conferido a cada chamada); membro ainda ativo; permissão `conectores`; ferramentas filtradas pelas permissões do perfil; equipe Naya sem vínculo = só leitura. Usa admin como contexto das ferramentas (tenant fixado em `client`). |
| `/c/[slug]/exportar`, `exportar/contatos`, `relatorios/exportar`, `nps/pesquisas/[id]/exportar` | Sessão + `exportGate` (perm da tela + `exportar_dados`) + log em `export_log` | `slug` → empresa via RLS |
| `/api/gateway/[channelId]/qr|status` | Sessão + `configuracoes` | canal via RLS; `no-store` |
| `/api/instagram/connect|callback` | Sessão + `state` | slug do `state` |

Rotas públicas por token (service_role, tenant derivado do token/linha, nunca de parâmetro livre):
| Rota | Token | Resolução |
|---|---|---|
| `/p/[token]` | 64 hex (`survey_invites.token`) ou preview | `survey_invites.client_id` (**ver achado do `PUBLIC_PATHS`**) |
| `/pesquisa/[token]` | `nps_invites.token` | `invite.client_id`; marca resposta com update condicional |
| `/q/[token]` | `questionnaire_assignments.token` | `questionnaires.client_id` |
| `/agendar/[slug]` | slug da empresa (público), `booking_holds.token` | slug → empresa; exige `client_settings.booking_enabled` [H: confirmar no código da página] ; limite de 3 marcações online por contato |
| `/indicacao/[code]`, `/minhas-indicacoes/[token]` | código do indicador / token | `referrers.client_id` |
| `/convite/[token]` | `invites.token` (32 hex) | `invites.client_id` + `role_id` |
| `/arte/[id]` | uuid da arte | `content_arts` por id (leitura pública por UUID, sem expiração) [H: aceitável, mas é link "não adivinhável"] |
| `/sair-email/[contactId]` | uuid do contato | descadastro de e-mail |
| `/privacidade`, `/login`, `/auth` | públicas | n/a |

### 7. Navegação (onde esconder um módulo)
- [C] `src/components/client-nav.tsx`: array `LINKS` (`href,label,icon,perm,unless,match,hint,area`), renderizado por `ClientNav`/`DesktopSidebar`/`MobileMenu`; filtro único = permissão (`perm` string ou lista; `*` vê tudo; `unless` esconde Chat da equipe para quem tem `conversas`). `linkTarget` escolhe a primeira seção da área que a pessoa pode ver. Há `PAGES` (busca do menu, Cmd-K) com `perm` próprio e herança `permOf(parent)`.
- [C] `src/lib/nav-areas.ts`: `AREAS` (radar, cerebro, marketing, satisfacao) com `groups.items[].perm`; `AreaNav` (`area-nav.tsx`) filtra por `hasAny`. Cérebro, Marketing e Satisfação não têm `perm` por item (a área inteira depende da perm do item do menu/layout).
- [C] `settings-nav.tsx`: grupos montados em `configuracoes/layout.tsx` (único condicional: grupo "Acesso" só com `equipe`).
- [C] Barra de comando (`CommandBar`/assistente) e sino (`AlertsSlot`) recebem `perms`; `NewMessageSound` só com `conversas`; selos (`badges`) só para quem tem a permissão.
- **`menu-items-order.tsx` NÃO é o menu do sistema:** é a lista arrastável das opções do **menu de WhatsApp do cliente final** (`menu_items`, `ai_settings.menu_enabled/menu_options/menu_greeting`). Preferência de atendimento, não módulo.
- Ponto de extensão para esconder módulo desabilitado: (1) filtro em `LINKS`/`PAGES`/`AREAS` (hoje só `perm`; bastaria um segundo predicado vindo do servidor, p.ex. prop `enabledModules` calculada no `c/[slug]/layout.tsx`, que já carrega `client`); (2) bloqueio de rota nos layouts de área e `NoAccess`; (3) actions/RLS para impedir uso por API direta; (4) workers (`automations.active`, `claim_*`) e webhooks. Esconder só no menu não bloquearia URL, actions nem RLS. [H]

### 8. Configurações por empresa (colunas relevantes)
| Tabela | Colunas / flags (derivadas das migrations) | Observação |
|---|---|---|
| `clients` | `id, slug, name, segment, timezone, plan, daily_ai_budget_cents, demo, created_at` + `city, cnpj, cep, street, street_number, complement, neighborhood, phone, email, opened_on` | `plan` rótulo; `demo` gate técnico |
| `client_settings` | `assistant_name, booking_days/open/close/step/notice_hours/max_days, cancel_notice_hours, quiet_start/end, summary_hour, deposit_enabled/type/value, pix_*, google_review_url, review_min_score, agenda_view, booking_enabled, booking_needs_approval, lead_name_at, lead_phone_at, lead_email_enabled/required/message, weather_enabled` | Preferências/flags técnicas por empresa (agenda online, lead, clima, sinal) |
| `ai_settings` | `chat/classify/transcribe_provider/model, fallback[], own_key, suggestion_mode, reply_mode, menu_enabled, menu_options, menu_greeting, languages, provider_models, assistant_ai, report_ai, voice_reply, voice_gender` | Modo/provedor da IA; `suggestion_mode`/`reply_mode` parecem "liga/desliga IA" mas são modo de resposta |
| `channels` | `kind` (whatsapp, instagram, messenger, whatsapp_gateway, simulado...), `status`, `active`, `external_id`, `settings` | Habilitação técnica por canal |
| `automations` | `kind, active, archived_at, managed, channels[], steps, audience, schedule, trigger_event, stop_when, min_interval_days, email_template_id, survey_id` | "Máquinas": ligar/desligar por empresa |
| `client_email_settings` | `from_name, from_address, reply_to, logo_tone` | Remetente de e-mail |
| `notification_targets` | `kind, address, daily_summary, user_id` | Quem recebe o resumo |
| `business_hours`, `business_exceptions`, `close_reasons`, `quick_replies`, `nps_touchpoints`, `departments`, `menu_items`, `brand_kits` | por empresa | Cadastros/preferências |

Parecem módulos mas **não são**: `weather_enabled`, `booking_enabled`, `lead_email_enabled`, `deposit_enabled`, `menu_enabled`, `voice_reply`, `suggestion_mode`, `reply_mode`, `automations.active`, `channels.active`, `notification_targets.daily_summary`. Nenhum amarra a plano ou contrato.

### 9. Tabelas por domínio (nomes derivados das migrations; 90 por regex de `create table`)
- **Plataforma/tenant/acesso:** clients, naya_staff, roles, members, invites, mcp_tokens, worker_heartbeats, email_quota_usage, export_log, secrets, integrations
- **Canais e entrada:** channels, gateway_instances, inbound_failures, notification_targets
- **Conversas e atendimento:** conversations, messages, conversation_notes, team_rooms, team_messages, team_reads, quick_replies, close_reasons, departments, menu_items, message_templates
- **Contatos e CRM (Radar):** contacts, contact_identities, contact_memory, contact_merge_log, contact_resolution_log, contact_deletion_log, tags, crm_filters, crm_tasks
- **Agenda e catálogo:** appointments, appointment_history, booking_holds, business_hours, business_exceptions, professionals, offerings, professional_offerings, pending_actions
- **IA e Cérebro:** ai_settings, ai_usage, speech_usage, translation_usage, brain_items, brain_documents, brain_chunks, brain_pending, brain_history, brain_exams, contact_memory (também)
- **Automações (Máquinas) e e-mail:** automations, automation_runs, daily_summary_log, email_templates, client_email_settings, email_marketing_executions, email_individual_sends
- **Satisfação e pesquisas:** nps_responses, nps_invites, nps_answers, nps_touchpoints, surveys, survey_questions, survey_invites, survey_responses, survey_answers
- **Questionários:** questionnaires, questionnaire_versions, questionnaire_assignments, questionnaire_responses, questionnaire_answers, questionnaire_acceptances
- **Marketing:** campaigns, content_arts, content_copies, art_templates, brand_kits, referral_programs, referrers, referrals, referral_rewards, ads
- **Relatórios e outros:** reports, meeting_minutes, sales (legado; vendas fora do sistema)
- **Config empresa:** client_settings

Tabelas **sem `client_id`**: clients (é a própria empresa), naya_staff, worker_heartbeats, email_quota_usage.

### 10. Riscos e pendências priorizadas
| # | Item | Tipo | Gravidade |
|---|---|---|---|
| 1 | Nenhum direito comercial (plan, módulos, cotas, status da empresa, trial) é aplicado; `plan` é só rótulo | Lacuna de produto (comprovada) | Alta para o objetivo de módulos comerciais |
| 2 | `/p/[token]` fora de `PUBLIC_PATHS` do proxy (pesquisas personalizadas podem redirecionar anônimo para login) | Possível bug (confirmar em produção) | Média |
| 3 | `equipe` pode escalar para dono por API direta (sem trigger em `roles.is_owner`/`members.role_id`) | Hipótese de segurança | Baixa a média |
| 4 | `mensagem-ia.ts:55` lê `contacts` só por id com service_role | Desvio da regra "sempre `client_id`" | Baixa |
| 5 | Dashboard (`/c/[slug]`) sem `perm` no menu: conferir se algum cartão expõe áreas sem permissão | A confirmar | Baixa |
| 6 | Jobs globais não consultam estado da empresa (sem suspensão/plano): uma empresa "desativada" continuaria processando fila e recebendo resumo (exceto demo, que não recebe resumo) | Consequência da falta de status | Média quando houver cobrança |
| 7 | Pendências do doc SECURITY DEFINER: senha vazada, 10 funções sem search_path, RLS sem policy a confirmar | Já registradas | Baixa |

