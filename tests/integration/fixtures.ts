// Duas empresas completas (A e B), com pelo menos uma linha em cada tabela, e as pessoas de cada uma.
import { randomUUID } from "node:crypto";
import type { TestDb } from "./db";

export type Company = {
  id: string;
  owner: string; // dono
  reception: string; // perfil Recepção (conversas e agenda)
  ids: Record<string, string>;
};

const one = async (db: TestDb, sql: string, params: unknown[]) => String((await db.query(sql, params)).rows[0].id);

// Dia fixo da linha de resumo diário de cada empresa. Antes era current_date - 1: com o relógio andando, esse "ontem"
// caía nos dias que resumo-diario.test.ts reivindica e quebrava o teste (ver o teste anticolisão lá).
export const FIXTURE_SUMMARY_DAY = "2000-01-01";

async function user(db: TestDb, email: string) {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
  return id;
}

export async function company(db: TestDb, tag: string): Promise<Company> {
  const s = `${tag.toLowerCase()}-${randomUUID().slice(0, 8)}`;
  const c = await one(db, "insert into clients (slug, name, segment) values ($1, $2, 'estetica') returning id", [s, `Empresa ${tag}`]);
  const owner = await user(db, `dono-${s}@teste.naya`);
  const reception = await user(db, `recepcao-${s}@teste.naya`);
  const role = (name: string) => one(db, "select id from roles where client_id = $1 and name = $2", [c, name]);
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Dona'), ($1, $4, $5, 'Recepção')", [c, owner, await role("Dono"), reception, await role("Recepção")]);

  const ids: Record<string, string> = {};
  const add = async (key: string, sql: string, params: unknown[] = []) => (ids[key] = await one(db, sql, [c, ...params]));
  // Convite com e-mail quando a coluna existe (migração 20261214000032); antes dela, como era (testes que aplicam só parte das migrações).
  const hasInviteEmail = (await db.query("select 1 from information_schema.columns where table_schema = 'public' and table_name = 'invites' and column_name = 'email'")).rows.length > 0;
  await db.query(`insert into invites (client_id, role_id${hasInviteEmail ? ", email" : ""}) values ($1, $2${hasInviteEmail ? ", 'convidado@exemplo.com'" : ""})`, [c, await role("Atendente")]);
  await add("channel", "insert into channels (client_id, kind, name, external_id) values ($1, 'simulado', 'Simulador', $2) returning id", [`sim-${s}`]);
  await db.query("insert into secrets (client_id, owner_kind, owner_id, name, value_enc) values ($1, 'channel', $2, 'token', 'v1.x.y.z')", [c, ids.channel]);
  await db.query("insert into gateway_instances (client_id, channel_id, instance_name) values ($1, $2, $3)", [c, ids.channel, `inst-${s}`]);
  await db.query("insert into ai_usage (client_id, task, provider, model, input_tokens, output_tokens, cost_micros) values ($1, 'chat', 'sistema', 'regras', 0, 0, 0)", [c]);
  await add("professional", "insert into professionals (client_id, name) values ($1, 'Ana') returning id");
  await add("offering", "insert into offerings (client_id, name, duration_min, price) values ($1, 'Limpeza de pele', 60, 180) returning id");
  await db.query("insert into professional_offerings (client_id, professional_id, offering_id) values ($1, $2, $3)", [c, ids.professional, ids.offering]);
  await db.query("insert into integrations (client_id, kind) values ($1, 'google_calendar')", [c]);
  await add("item", "insert into brain_items (client_id, layer, key, question, answer) values ($1, 'operations', 'horarios', 'Horário', 'Seg a sáb, 9h às 18h') returning id");
  await add("document", "insert into brain_documents (client_id, name, kind) values ($1, 'Tabela', 'texto') returning id");
  await db.query("insert into brain_chunks (client_id, item_id, content) values ($1, $2, 'Atendemos de segunda a sábado')", [c, ids.item]);
  await db.query("insert into brain_pending (client_id, kind, question) values ($1, 'sem_resposta', 'Tem estacionamento?')", [c]);
  await db.query("insert into brain_history (client_id, item_id, action) values ($1, $2, 'criou')", [c, ids.item]);
  await db.query("insert into brain_exams (client_id, provider, model, segment, total, ok, gaps, errors, score) values ($1, 'google', 'gemini-2.5-flash', 'estetica', 30, 24, 4, 2, 80)", [c]);
  await add("ad", "insert into ads (client_id, external_id, name) values ($1, $2, 'Promo Setembro') returning id", [`ad-${s}`]);
  await add("contact", "insert into contacts (client_id, name, phone, ad_id, source) values ($1, 'Carla', '5511987654321', $2, 'anuncio') returning id", [ids.ad]);
  await db.query("insert into contact_identities (client_id, contact_id, channel_kind, external_id) values ($1, $2, 'simulado', 'carla')", [c, ids.contact]);
  await db.query("insert into contact_memory (client_id, contact_id, fact) values ($1, $2, 'Prefere horários de manhã')", [c, ids.contact]);
  await add("conversation", "insert into conversations (client_id, contact_id, channel_id) values ($1, $2, $3) returning id", [ids.contact, ids.channel]);
  await add("message", "insert into messages (client_id, conversation_id, channel_id, direction, author, body, external_id) values ($1, $2, $3, 'in', 'contato', 'Oi!', 'm1') returning id::text as id", [ids.conversation, ids.channel]);
  // Sempre no futuro relativo a "agora" (nunca uma data fixa): contact_crm.pipeline_stage só marca "agendado"
  // quando existe appointment com starts_at > now(), e uma data fixa vira passado puro acaso do dia em que os
  // testes rodam (foi exatamente isso que quebrou em 2026-10-01, sem relação com nenhuma mudança de código).
  await add("appointment", "insert into appointments (client_id, contact_id, offering_id, professional_id, starts_at, ends_at) values ($1, $2, $3, $4, now() + interval '2 days', now() + interval '2 days 1 hour') returning id", [ids.contact, ids.offering, ids.professional]);
  await db.query("insert into sales (client_id, contact_id, appointment_id, ad_id, amount) values ($1, $2, $3, $4, 180)", [c, ids.contact, ids.appointment, ids.ad]);
  await db.query("insert into message_templates (client_id, name, body) values ($1, 'lembrete', 'Oi {{1}}, lembrete do seu horário')", [c]);
  // 'reativacao': kind sem automação de sistema criada por trigger (diferente de 'lembrete'/'falta_deteccao'),
  // pra não ambiguar com elas nos testes — aqui só serve de FK genérica pra exercitar automation_runs.
  await add("automation", "insert into automations (client_id, kind, name) values ($1, 'reativacao', 'Reativação de leads') returning id");
  await db.query("insert into automation_runs (client_id, automation_id, contact_id, appointment_id, due_at) values ($1, $2, $3, $4, now())", [c, ids.automation, ids.contact, ids.appointment]);
  // E-mail Marketing (C.2): remetente, uma máquina (desligada, com o template padrão que nasce com a empresa) e uma rodada.
  await db.query("insert into client_email_settings (client_id, from_name, from_address) values ($1, 'Studio', 'contato@naya.com.br')", [c]);
  await add("email_machine", "insert into automations (client_id, kind, name, channels, email_template_id, audience, schedule) values ($1, 'email_marketing', 'E-mail de teste', '{email}', (select id from email_templates where client_id = $1 and is_default), '{}', '{\"mode\":\"agora\"}') returning id");
  await db.query("insert into email_marketing_executions (client_id, automation_id, scheduled_for) values ($1, $2, now())", [c, ids.email_machine]);
  await db.query("insert into email_individual_sends (client_id, contact_id, request_id, to_email, subject, status) values ($1, $2, gen_random_uuid(), 'carla@exemplo.com', 'Olá', 'enviado')", [c, ids.contact]);
  await db.query("insert into daily_summary_log (client_id, day, status, recipients) values ($1, $2, 'enviado', 1)", [c, FIXTURE_SUMMARY_DAY]);
  await add("pendingAction", `insert into pending_actions (client_id, kind, label, payload, requested_by, requested_by_name)
    values ($1, 'agendar', 'Agendar Carla', $2, 'mcp', 'Claude') returning id`,
    [JSON.stringify({ kind: "agendar", label: "Agendar Carla", contactId: ids.contact, startsAt: "2026-12-01T13:00:00-03:00", durationMin: 60, professionalId: ids.professional, offeringId: ids.offering })]);
  await add("nps", "insert into nps_responses (client_id, contact_id, score, professional_id) values ($1, $2, 10, $3) returning id", [ids.contact, ids.professional]);
  const point = (name: string) => one(db, "select id from nps_touchpoints where client_id = $1 and name = $2", [c, name]);
  await db.query("insert into nps_answers (client_id, response_id, touchpoint_id, label, score) values ($1, $2, $3, 'Recepção', 9), ($1, $2, $4, 'Ana', 10)",
    [c, ids.nps, await point("Recepção"), await point("Profissional que te atendeu")]);
  // created_at antigo: o gatilho invite_window_guard descartaria um segundo convite recente do mesmo contato (survey_invites logo abaixo).
  await db.query("insert into nps_invites (client_id, contact_id, professional_id, created_at) values ($1, $2, $3, now() - interval '60 days')", [c, ids.contact, ids.professional]);
  await add("survey", "insert into surveys (client_id, name) values ($1, 'Satisfação geral') returning id");
  await add("surveyQuestion", "insert into survey_questions (client_id, survey_id, type, text, touchpoint_id) values ($1, $2, 'nps', 'De 0 a 10, qual a chance de nos recomendar?', $3) returning id", [ids.survey, await point("Recepção")]);
  await add("surveyInvite", "insert into survey_invites (client_id, survey_id, contact_id) values ($1, $2, $3) returning id", [ids.survey, ids.contact]);
  await add("surveyResponse", "insert into survey_responses (client_id, survey_id, invite_id) values ($1, $2, $3) returning id", [ids.survey, ids.surveyInvite]);
  await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, '{\"score\": 9}')", [ids.surveyResponse, ids.surveyQuestion, c]);
  // Identidade, etiquetas e exportação (P0): um registro em cada tabela nova.
  await db.query("insert into tags (client_id, name, name_key) values ($1, 'vip', 'vip')", [c]);
  await db.query("insert into contact_resolution_log (client_id, origin, action, classe, contact_id) values ($1, 'canal', 'criado', 'novo', $2)", [c, ids.contact]);
  await db.query("insert into contact_merge_log (client_id, survivor_id, duplicate_id, mode, snapshot) values ($1, $2, $3, 'apagado', '{}')", [c, ids.contact, randomUUID()]);
  await db.query("insert into export_log (client_id, user_id, user_name, dataset, scope, record_count, fields) values ($1, $2, 'Dona', 'contatos', 'todos', 1, '{name}')", [c, owner]);
  // Auditoria de exclusão de contato (F08): só identificador técnico e contagens, sem dado pessoal.
  // (testes que montam o banco só até uma migração antiga, como o do Telegram, ainda não têm a tabela)
  if ((await db.query("select to_regclass('public.contact_deletion_log') as t")).rows[0].t) {
    await db.query("insert into contact_deletion_log (client_id, contact_id, deleted_by_user_id, deleted_by_name, result) values ($1, $2, $3, 'Dona', '{}')", [c, randomUUID(), owner]);
  }
  // Fila de mensagens recebidas que não chegaram a ser gravadas (F10): só o servidor lê. Payload vazio e erro genérico, sem dado pessoal.
  if ((await db.query("select to_regclass('public.inbound_failures') as t")).rows[0].t) {
    await db.query("insert into inbound_failures (client_id, channel_id, external_id, payload, error) values ($1, $2, $3, '{}', 'erro de exemplo')", [c, ids.channel, `falha-${s}`]);
  }
  // Módulos por empresa (20261214000004): o histórico precisa de uma linha por empresa (client_modules já nasce com a empresa, pelo gatilho).
  // (testes que montam o banco só até uma migração antiga ainda não têm a tabela)
  if ((await db.query("select to_regclass('public.client_module_events') as t")).rows[0].t) {
    await db.query("insert into client_module_events (client_id, module_key, action, reason, by_user) values ($1, 'agenda', 'enabled', 'carga de exemplo', $2)", [c, owner]);
  }
  // Onboarding Inteligente (20261214000015): uma sessão por empresa, para a matriz de visibilidade.
  // (testes que montam o banco só até uma migração antiga ainda não têm a tabela)
  if ((await db.query("select to_regclass('public.onboarding_sessions') as t")).rows[0].t) {
    await db.query("insert into onboarding_sessions (client_id, template_key, created_by) values ($1, 'academia', $2)", [c, owner]);
  }
  // Modalidades da empresa (20261214000016): uma linha por empresa, para a matriz de visibilidade.
  if ((await db.query("select to_regclass('public.company_modalities') as t")).rows[0].t) {
    await db.query("insert into company_modalities (client_id, bank_key, name, what_is, created_by) values ($1, 'musculacao', 'Musculação', 'Treino com pesos.', $2)", [c, owner]);
  }
  // Grade de aulas (20261214000017): uma aula e uma confirmação por empresa, ligadas à modalidade acima.
  if ((await db.query("select to_regclass('public.class_sessions') as t")).rows[0].t) {
    const mod = (await db.query("select id from company_modalities where client_id = $1 limit 1", [c])).rows[0]?.id;
    if (mod) await db.query("insert into class_sessions (client_id, modality_id, weekday, start_time, end_time, instructor, created_by) values ($1, $2, 1, '18:00', '19:00', 'Instrutor de exemplo', $3)", [c, mod, owner]);
    await db.query("insert into class_schedule_confirmations (client_id, confirmed_by) values ($1, $2)", [c, owner]);
  }
  // Integrações por webhook (20261214000018): uma integração e um aviso por empresa, para a matriz de visibilidade.
  if ((await db.query("select to_regclass('public.integration_endpoints') as t")).rows[0].t) {
    const ep = (await db.query("insert into integration_endpoints (client_id, name, created_by) values ($1, 'Sistema de gestão', $2) returning id", [c, owner])).rows[0].id;
    await db.query("insert into integration_events (client_id, endpoint_id, external_id, event_type, payload, contact_id) values ($1, $2, 'aviso-exemplo', 'aviso.personalizado', '{}', $3)", [c, ep, ids.contact]);
    // Lista de cobrança (20261214000019): o texto, a lista em aberto e um contato nela, ligado ao aviso de exemplo.
    if ((await db.query("select to_regclass('public.dispatch_items') as t")).rows[0].t) {
      const ev = (await db.query("select id from integration_events where client_id = $1 and external_id = 'aviso-exemplo'", [c])).rows[0].id;
      await db.query("insert into integration_message_texts (client_id, event_type, body, updated_by) values ($1, 'cobranca.falhou', 'Oi {nome}, a cobrança de {valor} não passou.', $2)", [c, owner]);
      const list = (await db.query("insert into dispatch_lists (client_id, kind) values ($1, 'cobranca') returning id", [c])).rows[0].id;
      await db.query("insert into dispatch_items (client_id, list_id, contact_id, event_id, vars) values ($1, $2, $3, $4, '{\"valor\":\"129,90\"}')", [c, list, ids.contact, ev]);
    }
    // Conector EVO (20261214000020): um conector e um aluno no espelho por empresa. Usa a integração acima para não mudar as contagens da fatia 1.
    if ((await db.query("select to_regclass('public.evo_connectors') as t")).rows[0].t) {
      const conn = (await db.query("insert into evo_connectors (client_id, endpoint_id, start_date, created_by) values ($1, $2, '2026-11-01', $3) returning id", [c, ep, owner])).rows[0].id;
      await db.query("insert into evo_members (client_id, connector_id, member_id, contact_id, birth_md, membership_name) values ($1, $2, 101, $3, '04-12', 'Mensal')", [c, conn, ids.contact]);
    }
  }
  await db.query("insert into crm_filters (client_id, name, conditions) values ($1, 'VIP', '{\"purchases_gte\": 1}')", [c]);
  await db.query("insert into crm_tasks (client_id, contact_id, kind, reason, message) values ($1, $2, 'mensagem_ia', 'Aniversariantes', 'Parabéns!')", [c, ids.contact]);
  // Ritmo das respostas no QR (20261214000031): uma vez de resposta usada no número.
  if ((await db.query("select to_regclass('public.reply_send_slots') as t")).rows[0].t) {
    await db.query("insert into reply_send_slots (client_id, channel_id) values ($1, $2)", [c, ids.channel]);
  }
  // F60 (20261214000030): limite de envio em massa do número e uma vaga do dia já usada.
  if ((await db.query("select to_regclass('public.bulk_send_slots') as t")).rows[0].t) {
    await db.query("insert into channel_bulk_limits (channel_id, client_id, daily_limit, updated_by_name) values ($1, $2, 150, 'Equipe Naya')", [ids.channel, c]);
    await db.query("insert into bulk_send_slots (client_id, channel_id, crm_task_id, local_day) select $1, $2, id, current_date from crm_tasks where client_id = $1 and kind = 'mensagem_ia' limit 1", [c, ids.channel]);
  }
  await db.query("insert into reports (client_id, title, period_label, date_from, date_to, doc, slides, created_by) values ($1, 'Relatório', 'Setembro', '2026-09-01', '2026-09-30', '{}', '[]', $2)", [c, owner]);
  await db.query("insert into meeting_minutes (client_id, title, content, created_by, created_by_name) values ($1, 'Reunião de setembro', 'Discutimos metas do próximo mês.', $2, 'Dona')", [c, owner]);
  await add("program", "insert into referral_programs (client_id, name, reward_type, reward_value, trigger) values ($1, 'Indique e ganhe', 'desconto_pct', 10, 'compareceu') returning id");
  await add("referrer", "insert into referrers (client_id, program_id, contact_id, code) values ($1, $2, $3, $4) returning id", [ids.program, ids.contact, `C${s.replace(/[^a-z0-9]/g, "").toUpperCase().slice(0, 12)}`]);
  await add("friend", "insert into contacts (client_id, name, source) values ($1, 'Amiga indicada', 'indicacao') returning id");
  await add("referral", "insert into referrals (client_id, program_id, referrer_id, referred_contact_id) values ($1, $2, $3, $4) returning id", [ids.program, ids.referrer, ids.friend]);
  await db.query("insert into referral_rewards (client_id, referral_id, beneficiary, contact_id, description) values ($1, $2, 'indicado', $3, '10% de desconto')", [c, ids.referral, ids.friend]);
  await db.query("insert into content_arts (client_id, title) values ($1, 'Promoção')", [c]);
  await db.query("insert into art_templates (client_id, name) values ($1, 'Promoção da semana')", [c]);
  await db.query("insert into content_copies (client_id, objective, channel, body) values ($1, 'promocao', 'instagram', 'Texto')", [c]);
  await db.query("insert into departments (client_id, name) values ($1, 'Recepção')", [c]);
  // Data fixa (e distante de qualquer data usada por outros testes de agenda): antes era relativa a now(),
  // o que fazia essa reserva "flutuar" com o relógio real e ocasionalmente cair em cima da janela fixa que
  // outro teste verifica, tornando o resultado dependente da hora em que a suíte roda.
  await db.query("insert into booking_holds (client_id, professional_id, starts_at, ends_at, token) values ($1, $2, '2027-06-15 10:00-03', '2027-06-15 11:00-03', 'x')", [c, ids.professional]);
  // Horários por dia e datas especiais (20261214000001): testes que migram só até uma versão antiga ainda usam estas fixtures.
  if ((await db.query("select to_regclass('public.business_hours') as t")).rows[0].t) {
    await db.query("insert into business_hours (client_id, weekday, open_time, close_time, book_from, book_until) values ($1, 1, '05:00', '23:00', '08:00', '20:00')", [c]);
    await db.query("insert into business_exceptions (client_id, day, kind, label) values ($1, '2027-12-25', 'fechado', 'Natal')", [c]);
  }
  await db.query("insert into campaigns (client_id, name) values ($1, 'Primavera')", [c]);
  const general = await one(db, "select id from team_rooms where client_id = $1 and is_general", [c]);
  await db.query("insert into team_messages (client_id, room_id, user_id, author_name, body) values ($1, $2, $3, 'Dona', 'Bom dia, equipe!')", [c, general, owner]);
  await db.query("insert into team_reads (client_id, room_id, user_id) values ($1, $2, $3)", [c, general, owner]);
  await db.query("insert into quick_replies (client_id, shortcut, title, body) values ($1, 'preco', 'Preços', 'Nossa tabela: ...')", [c]);
  await db.query("insert into conversation_notes (client_id, conversation_id, user_id, author_name, body) values ($1, $2, $3, 'Dona', 'Cliente VIP')", [c, ids.conversation, owner]);
  await db.query("insert into notification_targets (client_id, user_id, kind, address) values ($1, $2, 'email', 'dona@teste.naya')", [c, owner]);
  await db.query("insert into menu_items (client_id, label, answer) values ($1, 'Planos da academia', 'Temos planos mensal e anual.')", [c]);
  await db.query("insert into brand_kits (client_id, display_name, colors) values ($1, $2, '{\"primary\":\"#0f766e\"}')", [c, `Marca ${s}`]);
  await db.query("insert into speech_usage (client_id, chars, lang) values ($1, 80, 'pt-BR')", [c]);
  await db.query("insert into translation_usage (client_id, chars, from_lang, to_lang) values ($1, 120, 'es', 'pt')", [c]);
  await add("mcpOwner", "insert into mcp_tokens (client_id, user_id, user_name, name, token_hash) values ($1, $2, 'Dona', 'Claude da dona', $3) returning id", [owner, `hash-dona-${s}`]);
  await add("mcpReception", "insert into mcp_tokens (client_id, user_id, user_name, name, token_hash) values ($1, $2, 'Recepção', 'Claude da recepção', $3) returning id", [reception, `hash-recepcao-${s}`]);
  // Questionários: modelo com uma versão publicada, um envio, uma resposta com valor e o aceite (as respostas só entram pela página pública; aqui, pelo servidor).
  await add("questionnaire", "insert into questionnaires (client_id, name, required) values ($1, 'Ficha cadastral', true) returning id");
  await add("questionnaireVersion", `insert into questionnaire_versions (client_id, questionnaire_id, version, status, title, questions, acceptance_required, acceptance_text, published_at)
    values ($1, $2, 1, 'publicada', 'Ficha', '[{"key":"p1","type":"texto_curto","text":"Nome?","options":[],"required":true}]', true, 'Declaro que sou eu.', now()) returning id`, [ids.questionnaire]);
  await db.query("update questionnaires set current_version_id = $1 where id = $2", [ids.questionnaireVersion, ids.questionnaire]);
  await add("questionnaireAssignment", "insert into questionnaire_assignments (client_id, questionnaire_id, version_id, contact_id, status) values ($1, $2, $3, $4, 'enviado') returning id", [ids.questionnaire, ids.questionnaireVersion, ids.contact]);
  await add("questionnaireResponse", "insert into questionnaire_responses (client_id, questionnaire_id, version_id, assignment_id, contact_id) values ($1, $2, $3, $4, $5) returning id", [ids.questionnaire, ids.questionnaireVersion, ids.questionnaireAssignment, ids.contact]);
  await db.query("insert into questionnaire_answers (client_id, response_id, question_key, value) values ($1, $2, 'p1', '{\"text\":\"Carla\"}')", [c, ids.questionnaireResponse]);
  await db.query("insert into questionnaire_acceptances (client_id, response_id, contact_id, questionnaire_id, version_id, acceptance_text, acceptance_text_sha256, ip) values ($1, $2, $3, $4, $5, 'Declaro que sou eu.', $6, '203.0.113.7')",
    [c, ids.questionnaireResponse, ids.contact, ids.questionnaire, ids.questionnaireVersion, "b".repeat(64)]);
  return { id: c, owner, reception, ids };
}

export async function staffUser(db: TestDb) {
  const id = await user(db, `equipe-${randomUUID().slice(0, 8)}@naya.test`);
  await db.query("insert into naya_staff (user_id) values ($1)", [id]);
  return id;
}
