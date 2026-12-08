"use server";

import { MODALITY_BANK } from "@/lib/modalities";
import { parseTimes } from "@/lib/class-schedule";
import { normalizeBookingDays } from "@/lib/agenda-ui";
import { businessSummary, nationalHolidays, parseExceptionForm, parseWeeklyForm } from "@/lib/schedule-rules";
import { parseBudgetCents } from "@/lib/ai-budget";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { aiKeys } from "@/lib/ai";
import { parseAnswerMode, resolveAiMode } from "@/lib/ai-mode-rules";
import { AI_PROVIDERS, type AiProvider, isProvider, PROVIDER_LABEL } from "@/lib/ai-prompt";
import { validWhatsAppId, validWhatsAppToken, whatsappPhoneInfo, whatsappSubscribe } from "@/lib/channels/whatsapp";
import { disconnectInstagramChannel } from "@/lib/channels/instagram-connect";
import { type ConnectResult, connectGatewayForSession } from "@/lib/gateway/connect";
import { type DisconnectResult, disconnectGateway } from "@/lib/gateway/disconnect";
import { type PresenceResult, setGatewayAiReply, setGatewayPresence } from "@/lib/gateway/presence-setting";
import { rebuildGatewayForSession } from "@/lib/gateway/rebuild";
import { ownMediaUrl } from "@/lib/media";
import { saveEmailRequestMessage } from "@/lib/email-request-config";
import { emailRequestFlags, isEmailRequestMode } from "@/lib/email-request-mode";
import { EMAIL_REQUEST_MAX_CHARS } from "@/lib/lead-rules";
import { MENU_OPTIONS } from "@/lib/reply";
import { encrypt } from "@/lib/secrets";
import { speechConfigured, synthesize } from "@/lib/speech";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Configurações da empresa. Quem pode mudar é decidido pelo banco (permissão "configuracoes").
const str = (form: FormData, key: string, max = 200) => String(form.get(key) ?? "").trim().slice(0, max);

async function context(form: FormData) {
  const supabase = await createClient();
  const slug = str(form, "slug");
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: perms } = await supabase.rpc("my_perms", { target: client.id });
  const list = (perms as string[] | null) ?? [];
  if (!list.includes("*") && !list.includes("configuracoes")) done(slug, "", "Você não tem permissão para mudar as configurações.");
  return { supabase, client };
}
function done(slug: string, tab: string, message: string): never {
  revalidatePath(`/c/${slug}`, "layout");
  redirect(`/c/${slug}/configuracoes${tab}?aviso=${encodeURIComponent(message)}`);
}
const time = (v: string, fallback: string) => (/^\d{2}:\d{2}$/.test(v) ? v : fallback);
const int = (v: string, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
};

export async function saveCompany(form: FormData) {
  const { supabase, client } = await context(form);
  const { cleanCep, cleanCnpj } = await import("@/lib/cnpj");
  const rawCnpj = str(form, "cnpj", 20);
  const cnpj = rawCnpj ? cleanCnpj(rawCnpj) : null;
  if (rawCnpj && !cnpj) done(client.slug, "", "CNPJ inválido: confira os números.");
  const rawCep = str(form, "cep", 10);
  const cep = rawCep ? cleanCep(rawCep) : null;
  if (rawCep && !cep) done(client.slug, "", "CEP inválido: use os 8 números.");
  const email = str(form, "email", 120).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) done(client.slug, "", "E-mail inválido.");
  const phone = str(form, "phone", 20).replace(/\D/g, "");
  if (phone && (phone.length < 10 || phone.length > 13)) done(client.slug, "", "Telefone inválido: use DDD e número.");
  const opened = str(form, "opened_on", 10);
  const { error } = await supabase.rpc("update_client_details", {
    target: client.id,
    data: {
      name: str(form, "name", 80), timezone: str(form, "timezone", 40), city: str(form, "city", 80),
      cnpj, cep, street: str(form, "street", 120), street_number: str(form, "street_number", 20), complement: str(form, "complement", 80),
      neighborhood: str(form, "neighborhood", 80), phone, email, opened_on: /^\d{4}-\d{2}-\d{2}$/.test(opened) ? opened : "",
    },
  });
  done(client.slug, "", error ? "Não foi possível salvar." : "Dados da empresa salvos.");
}

export async function saveService(form: FormData) {
  const { supabase, client } = await context(form);
  const days = normalizeBookingDays(form.getAll("days").map(Number));
  const review = str(form, "google_review_url", 300);
  const { error } = await supabase.from("client_settings").update({
    assistant_name: str(form, "assistant_name", 40) || "Naya",
    booking_days: days,
    booking_open: time(str(form, "booking_open"), "09:00"),
    booking_close: time(str(form, "booking_close"), "18:00"),
    booking_step: int(str(form, "booking_step"), 5, 240, 30),
    booking_notice_hours: int(str(form, "booking_notice_hours"), 0, 168, 2),
    booking_max_days: int(str(form, "booking_max_days"), 1, 365, 30),
    cancel_notice_hours: int(str(form, "cancel_notice_hours"), 0, 168, 24),
    quiet_start: time(str(form, "quiet_start"), "21:00"),
    quiet_end: time(str(form, "quiet_end"), "08:00"),
    booking_enabled: form.get("booking_enabled") === "on",
    booking_needs_approval: form.get("booking_needs_approval") === "on",
    google_review_url: /^https:\/\//.test(review) ? review : null,
    review_min_score: int(str(form, "review_min_score"), 7, 10, 9),
    agenda_view: ["dia", "semana", "grade", "mes", "profissionais"].includes(str(form, "agenda_view")) ? str(form, "agenda_view") : "semana",
    weather_enabled: form.get("weather_enabled") === "on",
    updated_at: new Date().toISOString(),
  }).eq("client_id", client.id);
  // Cadastro do cliente em separado: se o banco ainda não tiver as colunas, o resto continua salvando.
  const nameAt = str(form, "lead_name_at"), phoneAt = str(form, "lead_phone_at");
  // O pedido de e-mail (lead_email_enabled e lead_email_required) mora no cartão de Máquinas e não passa mais por aqui: salvar o Atendimento não mexe nele.
  const lead = error ? null : await supabase.from("client_settings").update({
    lead_name_at: ["primeira", "segunda", "nunca"].includes(nameAt) ? nameAt : "segunda",
    lead_phone_at: ["sempre", "agendar", "nunca"].includes(phoneAt) ? phoneAt : "agendar",
  }).eq("client_id", client.id);
  done(client.slug, "/atendimento", error ? "Não foi possível salvar." : lead?.error ? "Atendimento e agenda salvos. O cadastro do cliente ainda não pode ser salvo (falta atualizar o banco)." : "Atendimento e agenda salvos.");
}

// Horários por dia da semana (funcionamento + janela de agendamento). Também atualiza o resumo em client_settings
// (dias abertos e menor/maior horário), que os lembretes, as confirmações e o relatório "fora do horário" continuam lendo.
export async function saveWeeklyHours(form: FormData) {
  const { supabase, client } = await context(form);
  const parsed = parseWeeklyForm((k) => String(form.get(k) ?? "").trim());
  if ("error" in parsed) done(client.slug, "/atendimento", parsed.error);
  const { error } = await supabase.from("business_hours").upsert(
    parsed.rows.map((r) => ({ client_id: client.id, weekday: r.weekday, is_open: r.isOpen, open_time: r.open, close_time: r.close, book_from: r.bookFrom, book_until: r.bookUntil, updated_at: new Date().toISOString() })),
    { onConflict: "client_id,weekday" },
  );
  if (error) done(client.slug, "/atendimento", "Não foi possível salvar os horários.");
  const summary = businessSummary(parsed.rows);
  if (summary) await supabase.from("client_settings").update({ booking_days: summary.days, booking_open: summary.open, booking_close: summary.close, updated_at: new Date().toISOString() }).eq("client_id", client.id);
  done(client.slug, "/atendimento", "Horários por dia salvos.");
}

// Volta ao horário único (os horários por dia são apagados; o resumo em client_settings passa a ser o horário único).
export async function clearWeeklyHours(form: FormData) {
  const { supabase, client } = await context(form);
  const { error } = await supabase.from("business_hours").delete().eq("client_id", client.id);
  done(client.slug, "/atendimento", error ? "Não foi possível voltar ao horário padrão." : "Voltamos ao horário único para todos os dias.");
}

export async function saveException(form: FormData) {
  const { supabase, client } = await context(form);
  const parsed = parseExceptionForm((k) => String(form.get(k) ?? "").trim());
  if ("error" in parsed) done(client.slug, "/atendimento", parsed.error);
  const r = parsed.row;
  const { error } = await supabase.from("business_exceptions").upsert(
    { client_id: client.id, day: r.day, kind: r.kind, label: r.label, open_time: r.open, close_time: r.close, book_from: r.bookFrom, book_until: r.bookUntil },
    { onConflict: "client_id,day" },
  );
  done(client.slug, "/atendimento", error ? "Não foi possível salvar a data." : "Data especial salva.");
}

export async function deleteException(form: FormData) {
  const { supabase, client } = await context(form);
  const { error } = await supabase.from("business_exceptions").delete().eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, "/atendimento", error ? "Não foi possível remover a data." : "Data removida.");
}

// Só fecha nos feriados que a pessoa marcou e confirmou. As datas e os nomes vêm da nossa lista (nunca do formulário)
// e um dia que já tem data especial não é sobrescrito.
export async function addNationalHolidays(form: FormData) {
  const { supabase, client } = await context(form);
  const chosen = new Set(form.getAll("holiday").map(String));
  const year = new Date().getFullYear();
  const known = [year, year + 1].flatMap((y) => nationalHolidays(y));
  const picked = known.filter((h) => chosen.has(h.day));
  if (!picked.length) done(client.slug, "/atendimento", "Marque ao menos um feriado.");
  const { data: existing } = await supabase.from("business_exceptions").select("day").eq("client_id", client.id).in("day", picked.map((h) => h.day));
  const taken = new Set((existing ?? []).map((e) => e.day as string));
  const fresh = picked.filter((h) => !taken.has(h.day));
  if (fresh.length) {
    const { error } = await supabase.from("business_exceptions").insert(fresh.map((h) => ({ client_id: client.id, day: h.day, kind: "fechado", label: h.label.replace(/ \(.*\)$/, "") })));
    if (error) done(client.slug, "/atendimento", "Não foi possível salvar os feriados.");
  }
  done(client.slug, "/atendimento", `${fresh.length} feriado${fresh.length === 1 ? "" : "s"} marcado${fresh.length === 1 ? "" : "s"} como fechado${taken.size ? ` (${taken.size} já estava${taken.size === 1 ? "" : "m"} cadastrado${taken.size === 1 ? "" : "s"})` : ""}.`);
}

export async function saveSummary(form: FormData) {
  const { supabase, client } = await context(form);
  const { error } = await supabase.from("client_settings").update({ summary_hour: int(str(form, "summary_hour"), 5, 12, 8) }).eq("client_id", client.id);
  done(client.slug, "/resumo", error ? "Não foi possível salvar." : "Horário do resumo salvo.");
}

export async function addSummaryEmail(form: FormData) {
  const { supabase, client } = await context(form);
  const email = str(form, "email", 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) done(client.slug, "/resumo", "Digite um e-mail válido.");
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase.from("notification_targets").insert({ client_id: client.id, user_id: auth.user?.id ?? null, kind: "email", address: email, daily_summary: true, urgent: false }); // F56: cliente esperando avisa por alerta no painel, não por e-mail
  done(client.slug, "/resumo", error ? "Não foi possível adicionar." : `${email} vai receber o resumo.`);
}

export async function removeSummaryEmail(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("notification_targets").delete().eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, "/resumo", "E-mail removido.");
}

export async function saveAi(form: FormData) {
  const { supabase, client } = await context(form);
  const admin = createAdminClient();
  const now = new Date().toISOString();

  // Uma chave por IA: colar troca, marcar "remover" apaga. As chaves vão criptografadas para a tabela que só o servidor lê.
  const saved = new Set((await aiKeys(client.id)).map((k) => k.name));
  for (const p of AI_PROVIDERS) {
    const key = str(form, `key_${p}`, 400);
    if (form.get(`remove_${p}`) === "on") {
      await admin.from("secrets").delete().eq("client_id", client.id).eq("owner_kind", "ai").is("owner_id", null).eq("name", p);
      saved.delete(p);
    } else if (key) {
      await admin.from("secrets").upsert(
        { client_id: client.id, owner_kind: "ai", owner_id: null, name: p, value_enc: encrypt(key), updated_at: now },
        { onConflict: "client_id,owner_kind,owner_id,name" },
      );
      saved.add(p);
    }
  }
  const models = Object.fromEntries(AI_PROVIDERS.map((p) => [p, str(form, `model_${p}`, 80)]).filter(([, m]) => m));
  const { data: before } = await supabase.from("ai_settings").select("chat_provider, provider_models, reply_mode").eq("client_id", client.id).maybeSingle();
  // Como a Naya responde: os dois campos salvos saem do modo escolhido, validado aqui no servidor (a chave colada neste envio conta).
  const resolved = resolveAiMode({
    mode: parseAnswerMode(form.get("answer_mode")),
    submittedProvider: form.has("chat_provider") ? str(form, "chat_provider") : null,
    submittedReplyMode: form.has("reply_mode") ? str(form, "reply_mode") : null,
    fallback: form.getAll("fallback").map(String),
    keys: saved,
    current: { chat_provider: before?.chat_provider ?? null, reply_mode: before?.reply_mode ?? null },
  });
  if (!resolved.ok) done(client.slug, "/ia", resolved.error);
  const { chat_provider: provider, fallback, reply_mode } = resolved;
  // Trocou a IA principal ou o modelo dela: vale rodar a Prova do Cérebro.
  const changedAi = provider !== "sistema" && (before?.chat_provider !== provider || (before?.provider_models as Record<string, string> | null)?.[provider] !== models[provider]);

  const { error } = await supabase.from("ai_settings").update({
    chat_provider: provider, chat_model: null, provider_models: models, fallback, suggestion_mode: form.get("suggestion_mode") === "on",
    assistant_ai: form.get("assistant_ai") === "on",
    report_ai: form.get("report_ai") === "on",
    voice_reply: form.get("voice_reply") === "on",
    voice_gender: "feminina",
    reply_mode,
    languages: ["pt", ...form.getAll("languages").map(String).filter((l) => l === "en" || l === "es" || l === "outros")],
    own_key: provider !== "sistema" && saved.has(provider), updated_at: now,
  }).eq("client_id", client.id);
  // Teto diário: campo vazio, texto inválido ou negativo mantém o valor atual; só um zero digitado desliga a IA.
  const cents = parseBudgetCents(str(form, "budget", 20));
  if (cents !== null) await supabase.rpc("set_ai_budget", { target: client.id, cents });
  const missing = [provider, ...fallback].filter((p): p is AiProvider => isProvider(p) && !saved.has(p));
  done(client.slug, "/ia", error ? "Não foi possível salvar."
    : missing.length ? `Salvo, mas falta a chave de: ${missing.map((p) => PROVIDER_LABEL[p]).join(", ")}. Sem chave, essa IA é pulada.`
    : changedAi ? "Inteligência artificial salva. Você trocou a IA: rode a Prova do Cérebro (Cérebro › Prova) para conferir as respostas."
    : "Inteligência artificial salva.");
}

export type VoicePreviewState = { audioUrl?: string; error?: string } | null;

// Amostra curta da voz da Naya, para a pessoa ouvir antes de ligar "Responder em áudio".
export async function previewVoice(_prev: VoicePreviewState, form: FormData): Promise<VoicePreviewState> {
  const slug = str(form, "slug");
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) return { error: "Empresa não encontrada." };
  if (!speechConfigured()) return { error: "A voz da Naya ainda não foi configurada pela equipe Naya." };
  const audio = await synthesize({ clientId: client.id, text: "Oi! Eu sou a Naya, a inteligência artificial que atende os seus clientes.", lang: "pt", gender: "feminina", format: "mp3" });
  if (!audio) return { error: "Não foi possível gerar o áudio agora. Tente de novo em instantes." };
  return { audioUrl: `data:audio/mpeg;base64,${Buffer.from(audio).toString("base64")}` };
}

// Menu com números: só os campos do menu (o resto da IA continua em saveAi), para poder morar em Configurações → Conversas.
export async function saveMenuSettings(form: FormData) {
  const { supabase, client } = await context(form);
  const { error } = await supabase.from("ai_settings").update({
    menu_enabled: form.get("menu_enabled") === "on",
    menu_options: form.getAll("menu_options").map(String).filter((o) => o in MENU_OPTIONS),
    // Um e-mail sozinho aqui é o navegador preenchendo o campo por engano (gerenciador de senhas): ignora.
    menu_greeting: /^\S+@\S+\.\S+$/.test(str(form, "menu_greeting", 300)) ? null : str(form, "menu_greeting", 300) || null,
  }).eq("client_id", client.id);
  done(client.slug, "/conversas", error ? "Não foi possível salvar o menu com números." : "Menu com números salvo.");
}

// Serviços e profissionais ---------------------------------------------------------------
const money = (v: string) => {
  const n = Number(v.replace(/\./g, "").replace(",", "."));
  return v && Number.isFinite(n) && n >= 0 ? n : null;
};

export async function saveOffering(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id");
  const name = str(form, "name", 80);
  if (!name) done(client.slug, "/cadastros", "Dê um nome ao serviço.");
  const row = {
    name, description: str(form, "description", 300) || null,
    kind: ["servico", "consulta", "procedimento", "aula", "outro"].includes(str(form, "kind")) ? str(form, "kind") : "servico",
    duration_min: int(str(form, "duration_min"), 5, 720, 60),
    price: money(str(form, "price", 20)), promo_price: money(str(form, "promo_price", 20)),
    promo_until: /^\d{4}-\d{2}-\d{2}$/.test(str(form, "promo_until")) ? str(form, "promo_until") : null,
    active: form.get("active") !== "off",
  };
  const { error } = id ? await supabase.from("offerings").update(row).eq("id", id).eq("client_id", client.id) : await supabase.from("offerings").insert({ ...row, client_id: client.id });
  done(client.slug, "/cadastros", error ? "Não foi possível salvar o serviço." : `Serviço “${name}” salvo. A Naya já usa essas informações.`);
}

// ---------- Modalidades (Pacote B, fatia 2) ----------
// Quem edita: o dono e quem tem a permissão catalogo (a RLS confere de novo, como em serviços). Nada aqui apaga o texto de uma modalidade sem a pessoa pedir.
const modalityRow = (form: FormData) => ({
  name: str(form, "name", 80), what_is: str(form, "what_is", 600) || null, purpose: str(form, "purpose", 600) || null, benefits: str(form, "benefits", 600) || null,
  care_note: str(form, "care_note", 600) || null, audience: str(form, "audience", 200) || null,
});
const modalityError = (e: { code?: string } | null) => (!e ? null : e.code === "23505" ? "Já existe uma modalidade com esse nome." : e.code === "42P01" ? "As modalidades ainda não estão disponíveis neste ambiente." : "Não foi possível salvar a modalidade.");

// Cria (sem id) ou edita (com id) uma modalidade: qualquer campo do texto pode ser mudado, e a empresa pode criar as suas próprias.
export async function saveModality(form: FormData) {
  const { supabase, client } = await context(form);
  const { data: auth } = await supabase.auth.getUser();
  const id = str(form, "id");
  const row = modalityRow(form);
  if (row.name.length < 2) done(client.slug, "/modalidades", "Dê um nome à modalidade (pelo menos 2 letras).");
  const stamp = { updated_by: auth.user?.id ?? null, updated_at: new Date().toISOString() };
  const { error } = id
    ? await supabase.from("company_modalities").update({ ...row, active: form.get("active") !== "off", ...stamp }).eq("id", id).eq("client_id", client.id)
    : await supabase.from("company_modalities").insert({ ...row, client_id: client.id, bank_key: null, created_by: auth.user?.id ?? null, ...stamp });
  done(client.slug, "/modalidades", modalityError(error) ?? (id ? `Modalidade “${row.name}” salva. A Naya já usa o texto novo.` : `Modalidade “${row.name}” criada. A Naya já a conhece.`));
}

// Adiciona as sugestões marcadas: o texto do banco é COPIADO para a empresa (e passa a ser dela, editável). Quem já tem a sugestão não é duplicado nem sobrescrito.
export async function addBankModalities(form: FormData) {
  const { supabase, client } = await context(form);
  const { data: auth } = await supabase.auth.getUser();
  const chosen = new Set(form.getAll("bank").map(String));
  const picked = MODALITY_BANK.filter((m) => chosen.has(m.key));
  if (!picked.length) done(client.slug, "/modalidades", "Marque ao menos uma modalidade.");
  const { data: have, error: readError } = await supabase.from("company_modalities").select("bank_key, name").eq("client_id", client.id);
  if (readError) done(client.slug, "/modalidades", modalityError(readError)!);
  const keys = new Set((have ?? []).map((r) => r.bank_key as string | null));
  const names = new Set((have ?? []).map((r) => String(r.name).trim().toLowerCase()));
  const fresh = picked.filter((m) => !keys.has(m.key) && !names.has(m.name.trim().toLowerCase()));
  if (fresh.length) {
    const now = new Date().toISOString();
    const { error } = await supabase.from("company_modalities").insert(fresh.map((m, i) => ({
      client_id: client.id, bank_key: m.key, name: m.name, what_is: m.what_is, purpose: m.purpose, benefits: m.benefits, care_note: m.care, sort: 100 + i,
      created_by: auth.user?.id ?? null, updated_by: auth.user?.id ?? null, updated_at: now,
    })));
    if (error) done(client.slug, "/modalidades", modalityError(error)!);
  }
  done(client.slug, "/modalidades", `${fresh.length} modalidade${fresh.length === 1 ? "" : "s"} adicionada${fresh.length === 1 ? "" : "s"}${picked.length > fresh.length ? ` (${picked.length - fresh.length} já existia${picked.length - fresh.length === 1 ? "" : "m"})` : ""}. Edite o texto de cada uma como quiser.`);
}

// ---------- Grade de aulas (Pacote B, fatia 3): dias e horários de cada modalidade ----------
const sessionError = (e: { code?: string } | null) => (!e ? null : e.code === "23505" ? "Essa aula já está na grade nesse dia e horário." : e.code === "42P01" ? "A grade de aulas ainda não está disponível neste ambiente." : "Não foi possível salvar o horário.");

// Adiciona o mesmo horário em vários dias de uma vez (marcar Seg a Sex e salvar cria cinco linhas). Dia e horário que já existem não são duplicados nem sobrescritos.
export async function addClassSessions(form: FormData) {
  const { supabase, client } = await context(form);
  const { data: auth } = await supabase.auth.getUser();
  const modality = str(form, "modality_id");
  const days = [...new Set(form.getAll("day").map((d) => Number(d)))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  if (!days.length) done(client.slug, "/modalidades", "Marque ao menos um dia da semana.");
  const t = parseTimes(str(form, "start", 5), str(form, "end", 5));
  if (!t.ok) done(client.slug, "/modalidades", t.error);
  const times = t as { ok: true; start: string; end: string };
  const now = new Date().toISOString();
  const rows = days.map((weekday) => ({
    client_id: client.id, modality_id: modality, weekday, start_time: times.start, end_time: times.end, instructor: str(form, "instructor", 80) || null, note: str(form, "note", 200) || null,
    created_by: auth.user?.id ?? null, updated_by: auth.user?.id ?? null, updated_at: now,
  }));
  const { error } = await supabase.from("class_sessions").upsert(rows, { onConflict: "modality_id,weekday,start_time", ignoreDuplicates: true });
  done(client.slug, "/modalidades", sessionError(error) ?? `${days.length} horário${days.length === 1 ? "" : "s"} na grade. Confira e clique em “Confirmar que a grade está atualizada”.`);
}

export async function saveClassSession(form: FormData) {
  const { supabase, client } = await context(form);
  const { data: auth } = await supabase.auth.getUser();
  const t = parseTimes(str(form, "start", 5), str(form, "end", 5));
  if (!t.ok) done(client.slug, "/modalidades", t.error);
  const times = t as { ok: true; start: string; end: string };
  const { error } = await supabase.from("class_sessions").update({
    start_time: times.start, end_time: times.end, instructor: str(form, "instructor", 80) || null, note: str(form, "note", 200) || null,
    active: form.get("active") !== "off", updated_by: auth.user?.id ?? null, updated_at: new Date().toISOString(),
  }).eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, "/modalidades", sessionError(error) ?? "Horário salvo. Confira e confirme a grade.");
}

export async function removeClassSession(form: FormData) {
  const { supabase, client } = await context(form);
  const { error } = await supabase.from("class_sessions").delete().eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, "/modalidades", error ? "Não foi possível remover o horário." : "Horário removido. Confirme a grade para a Naya saber que está atualizada.");
}

// "Confirmar que a grade está atualizada": grava a data. Passados 30 dias sem confirmar, a Naya avisa o cliente para confirmar na recepção.
export async function confirmClassSchedule(form: FormData) {
  const { supabase, client } = await context(form);
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase.from("class_schedule_confirmations").upsert({ client_id: client.id, confirmed_at: new Date().toISOString(), confirmed_by: auth.user?.id ?? null }, { onConflict: "client_id" });
  done(client.slug, "/modalidades", error ? "Não foi possível confirmar a grade." : "Grade confirmada hoje. A Naya passa a responder com ela, sem avisar de mudança de horário.");
}

export async function removeModality(form: FormData) {
  const { supabase, client } = await context(form);
  const { error } = await supabase.from("company_modalities").delete().eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, "/modalidades", error ? "Não foi possível remover a modalidade." : "Modalidade removida. Você pode adicioná-la de novo pelas sugestões.");
}

export async function saveProfessional(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id");
  const name = str(form, "name", 80);
  if (!name) done(client.slug, "/cadastros", "Dê um nome ao profissional.");
  const row = { name, role: str(form, "role", 60) || null, active: form.get("active") !== "off" };
  const { data, error } = id
    ? await supabase.from("professionals").update(row).eq("id", id).eq("client_id", client.id).select("id").single()
    : await supabase.from("professionals").insert({ ...row, client_id: client.id }).select("id").single();
  if (!error && data) {
    // Quais serviços a pessoa faz (sem nenhum marcado, a agenda considera que faz todos).
    const chosen = form.getAll("offerings").map(String);
    await supabase.from("professional_offerings").delete().eq("professional_id", data.id).eq("client_id", client.id);
    if (chosen.length) await supabase.from("professional_offerings").insert(chosen.map((o) => ({ client_id: client.id, professional_id: data.id, offering_id: o })));
  }
  done(client.slug, "/cadastros", error ? "Não foi possível salvar o profissional." : `${name} salvo(a).`);
}

// Conversas: encerramento por inatividade e cadastro do e-mail (núcleo do piloto, 03/12/2026) --------------------------
// Com a tela de Máquinas fora do piloto, os dois se ajustam aqui. O encerramento é a linha de sistema kind='encerramento' da própria
// empresa: o id nunca vem do formulário. O banco ainda exige a permissão de Máquinas para gravar em automations (Dono e Gerente têm);
// o .select() faz a tela dizer a verdade quando a regra do banco deixa gravar 0 linhas, sem erro.
const ENCERRAMENTO_MAX_TEXT = 2000; // o mesmo limite da tela de Máquinas
const NO_DB_PERM = "Não foi possível salvar: o seu perfil não tem permissão para alterar esta configuração.";
const dbError = (error: { code?: string; message: string }, fallback: string) => (error.code === "P0001" ? error.message : fallback);

export async function toggleEncerramento(form: FormData) {
  const { supabase, client } = await context(form);
  const active = str(form, "active") === "true";
  const { data, error } = await supabase.from("automations").update({ active }).eq("client_id", client.id).eq("kind", "encerramento").select("id");
  done(client.slug, "/conversas", error ? dbError(error, "Não foi possível atualizar o encerramento automático.") : !data?.length ? NO_DB_PERM
    : active ? "Encerramento automático ligado. Vale para as próximas mensagens dos clientes." : "Encerramento automático desligado. As conversas só fecham pela equipe.");
}

export async function saveEncerramentoText(form: FormData) {
  const { supabase, client } = await context(form);
  const text = str(form, "text", ENCERRAMENTO_MAX_TEXT + 200);
  if (!text) done(client.slug, "/conversas", "Escreva a mensagem do aviso.");
  if (text.length > ENCERRAMENTO_MAX_TEXT) done(client.slug, "/conversas", `A mensagem pode ter até ${ENCERRAMENTO_MAX_TEXT} caracteres.`);
  const { data: automation } = await supabase.from("automations").select("id, steps").eq("client_id", client.id).eq("kind", "encerramento").limit(1).maybeSingle();
  if (!automation) done(client.slug, "/conversas", "O encerramento automático ainda não existe para esta empresa.");
  const prevStep = (automation.steps as Record<string, unknown>[] | null)?.[0] ?? {};
  const { data, error } = await supabase.from("automations").update({ steps: [{ ...prevStep, text }] }).eq("id", automation.id).eq("client_id", client.id).select("id");
  done(client.slug, "/conversas", error ? dbError(error, "Não foi possível salvar a mensagem.") : !data?.length ? NO_DB_PERM : "Mensagem do aviso salva.");
}

export async function saveEmailRequestModeConversas(form: FormData) {
  const { supabase, client } = await context(form);
  const mode = str(form, "mode", 10);
  if (!isEmailRequestMode(mode)) done(client.slug, "/conversas", "Escolha quando pedir o e-mail.");
  const { data, error } = await supabase.from("client_settings").update(emailRequestFlags(mode)).eq("client_id", client.id).select("client_id");
  done(client.slug, "/conversas", error ? "Não foi possível salvar (o banco ainda precisa ser atualizado)." : !data?.length ? NO_DB_PERM : "Cadastro do e-mail salvo.");
}

export async function saveEmailRequestTextConversas(form: FormData) {
  const { supabase, client } = await context(form);
  const r = await saveEmailRequestMessage(supabase, client.id, { text: str(form, "text", EMAIL_REQUEST_MAX_CHARS + 200), restore: form.get("restore") === "1" });
  done(client.slug, "/conversas", r.message);
}

// Conversas: respostas rápidas e motivos de encerramento ---------------------------------
export async function saveQuickReply(form: FormData) {
  const { supabase, client } = await context(form);
  const shortcut = str(form, "shortcut", 30).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9_-]/g, "");
  const title = str(form, "title", 80), body = str(form, "body", 2000);
  if (!shortcut || !title || !body) done(client.slug, "/conversas", "Preencha o atalho, o título e o texto.");
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const id = str(form, "id", 40);
  const row = { shortcut, title, body, category: str(form, "category", 40) || null, image_url: ownMediaUrl(str(form, "image_url", 500), client.id) };
  const { error } = id
    ? await supabase.from("quick_replies").update(row).eq("id", id).eq("client_id", client.id)
    : await supabase.from("quick_replies").insert({ ...row, client_id: client.id, created_by_name: (me as string | null) ?? "Equipe" });
  done(client.slug, "/conversas", error ? (error.code === "23505" ? `Já existe o atalho /${shortcut}.` : "Não foi possível salvar.") : `Resposta rápida /${shortcut} salva.`);
}

export async function deleteQuickReply(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("quick_replies").delete().eq("id", str(form, "id", 40)).eq("client_id", client.id);
  done(client.slug, "/conversas", "Resposta rápida removida.");
}

export async function addCloseReason(form: FormData) {
  const { supabase, client } = await context(form);
  const name = str(form, "name", 60);
  if (!name) done(client.slug, "/conversas", "Escreva o motivo.");
  const { data: last } = await supabase.from("close_reasons").select("sort").eq("client_id", client.id).order("sort", { ascending: false }).limit(1).maybeSingle();
  const { error } = await supabase.from("close_reasons").upsert({ client_id: client.id, name, active: true, sort: (last?.sort ?? 0) + 1 }, { onConflict: "client_id,name" });
  done(client.slug, "/conversas", error ? "Não foi possível salvar." : `Motivo “${name}” incluído.`);
}

export async function toggleCloseReason(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("close_reasons").update({ active: str(form, "active") === "1" }).eq("id", str(form, "id", 40)).eq("client_id", client.id);
  done(client.slug, "/conversas", "Motivos atualizados.");
}

// Pontos de contato da pesquisa de satisfação ---------------------------------------------
export async function addTouchpoint(form: FormData) {
  const { supabase, client } = await context(form);
  const name = str(form, "name", 60);
  const kind = ["canal", "pessoa", "ambiente", "servico"].includes(str(form, "kind")) ? str(form, "kind") : "ambiente";
  if (!name) done(client.slug, "/atendimento", "Escreva o ponto de contato.");
  const { data: last } = await supabase.from("nps_touchpoints").select("sort").eq("client_id", client.id).order("sort", { ascending: false }).limit(1).maybeSingle();
  const { error } = await supabase.from("nps_touchpoints").insert({ client_id: client.id, name, kind, sort: (last?.sort ?? 0) + 1 });
  done(client.slug, "/atendimento", error ? (error.code === "23505" ? "Esse ponto de contato já existe." : "Não foi possível salvar.") : `“${name}” incluído na pesquisa.`);
}

export async function toggleTouchpoint(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("nps_touchpoints").update({ active: str(form, "active") === "1" }).eq("id", str(form, "id", 40)).eq("client_id", client.id);
  done(client.slug, "/atendimento", "Pontos de contato atualizados.");
}


// Canais: WhatsApp (Cloud API oficial) -------------------------------------------------------
// O token do usuário do sistema vai criptografado; o Phone Number ID identifica o canal nos avisos da Meta.
export async function connectWhatsApp(form: FormData) {
  const { client } = await context(form);
  const phoneId = str(form, "phone_number_id", 30).replace(/\D/g, "");
  const wabaId = str(form, "waba_id", 30).replace(/\D/g, "");
  const token = str(form, "token", 1000).replace(/\s/g, "");
  if (!validWhatsAppId(phoneId) || !validWhatsAppId(wabaId)) done(client.slug, "/canais", "Confira os dois números de identificação (só dígitos), copiados da tela Configuração da API da Meta.");
  if (!validWhatsAppToken(token)) done(client.slug, "/canais", "Esse token não parece da Meta. Ele começa com EAA e é bem comprido: copie inteiro.");
  const info = await whatsappPhoneInfo(token, phoneId);
  if (!info.ok) done(client.slug, "/canais", `A Meta recusou (${info.error}). Confira o Phone Number ID e se o token tem as permissões do WhatsApp.`);

  const admin = createAdminClient();
  const { data: existing } = await admin.from("channels").select("id, client_id").eq("kind", "whatsapp").eq("external_id", phoneId).maybeSingle();
  if (existing && existing.client_id !== client.id) done(client.slug, "/canais", "Esse número de WhatsApp já está conectado em outra empresa.");
  const row = { name: info.data.display_phone_number ?? "WhatsApp", status: "conectado", active: true, settings: { waba_id: wabaId, verified_name: info.data.verified_name ?? null } };
  const channelId = existing?.id
    ?? (await admin.from("channels").insert({ client_id: client.id, kind: "whatsapp", external_id: phoneId, ...row }).select("id").single()).data?.id;
  if (!channelId) done(client.slug, "/canais", "Não foi possível salvar o canal.");
  if (existing) await admin.from("channels").update(row).eq("id", channelId);
  await admin.from("secrets").upsert(
    { client_id: client.id, owner_kind: "channel", owner_id: channelId, name: "bot_token", value_enc: encrypt(token), updated_at: new Date().toISOString() },
    { onConflict: "client_id,owner_kind,owner_id,name" },
  );
  const sub = await whatsappSubscribe(token, wabaId);
  if (!sub.ok) {
    await admin.from("channels").update({ status: "erro" }).eq("id", channelId);
    done(client.slug, "/canais", `O número foi salvo, mas a Meta não ligou os avisos de mensagem (${sub.error}). Confira o ID da conta do WhatsApp Business.`);
  }
  done(client.slug, "/canais", `WhatsApp ${row.name} conectado. Falta um passo na Meta: cadastrar o endereço da Naya em Webhooks (veja no cartão do WhatsApp).`);
}

export async function disconnectWhatsApp(form: FormData) {
  const { client } = await context(form);
  const admin = createAdminClient();
  const { data: channel } = await admin.from("channels").select("id").eq("id", str(form, "id", 40)).eq("client_id", client.id).eq("kind", "whatsapp").maybeSingle();
  if (!channel) done(client.slug, "/canais", "Canal não encontrado.");
  await admin.from("secrets").delete().eq("client_id", client.id).eq("owner_kind", "channel").eq("owner_id", channel.id);
  await admin.from("channels").update({ status: "desconectado" }).eq("id", channel.id);
  done(client.slug, "/canais", "WhatsApp desconectado. A Naya para de responder por ele; as conversas continuam guardadas.");
}

export async function disconnectInstagram(form: FormData) {
  const { client } = await context(form);
  const ok = await disconnectInstagramChannel(client.id, str(form, "id", 40));
  done(client.slug, "/canais", ok ? "Instagram desconectado. A Naya para de responder por ele; as conversas continuam guardadas." : "Canal não encontrado.");
}

// WhatsApp pelo celular (gateway, F44): prepara canal, instância e webhook da empresa. Só o slug da tela entra; a empresa e a permissão são decididas pela sessão
// (src/lib/gateway/connect.ts). Devolve o resultado (sem segredo) em vez de redirecionar: a tela de QR, na próxima fatia, precisa do channelId.
export async function connectWhatsAppGateway(form: FormData): Promise<ConnectResult> {
  return connectGatewayForSession(str(form, "slug"));
}

// "Refazer conexão" (gateway, F44/F30): só quando a credencial do canal está ausente ou ilegível (src/lib/gateway/rebuild.ts). Mesmo formato de retorno do "Conectar":
// a tela segue para o QR do canal. Só o slug entra; empresa, permissão e canal saem da sessão e do banco.
export async function rebuildWhatsAppGateway(form: FormData): Promise<ConnectResult> {
  return rebuildGatewayForSession(str(form, "slug"));
}

// Desconectar o WhatsApp pelo celular (gateway, F44): logout no gateway. Só o id do canal entra; empresa, permissão, instância e credencial saem da sessão e do banco
// (src/lib/gateway/disconnect.ts). Não apaga canal, instância nem credencial.
export async function disconnectWhatsAppGateway(form: FormData): Promise<DisconnectResult> {
  return disconnectGateway(str(form, "channel_id", 64));
}

// "Mostrar digitando/gravando antes de responder" (WhatsApp pelo celular): mescla só a chave presence em channels.settings (src/lib/gateway/presence-setting.ts).
// Só o id do canal e ligado/desligado entram; empresa e permissão saem da sessão e do banco. Devolve o valor realmente gravado.
export async function setWhatsAppGatewayPresence(form: FormData): Promise<PresenceResult> {
  return setGatewayPresence(str(form, "channel_id", 64), form.get("enabled") === "true");
}

// F55 (a) "A Naya responde neste WhatsApp" (WhatsApp pelo celular): mescla só a chave ai_reply em channels.settings, com as mesmas regras do "digitando".
export async function setWhatsAppGatewayAiReply(form: FormData): Promise<PresenceResult> {
  return setGatewayAiReply(str(form, "channel_id", 64), form.get("enabled") === "true");
}

// Opções próprias do menu com números -----------------------------------------------------
export async function saveMenuItem(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id", 40);
  const label = str(form, "label", 60), answer = str(form, "answer", 2000);
  if (!label || !answer) done(client.slug, "/ia", "Escreva o nome da opção e o texto que a Naya responde.");
  if (!id) {
    const { count } = await supabase.from("menu_items").select("id", { count: "exact", head: true }).eq("client_id", client.id);
    if ((count ?? 0) >= 8) done(client.slug, "/ia", "O menu aceita até 9 opções no total (para o cliente responder com um número só).");
  }
  const { error } = id
    ? await supabase.from("menu_items").update({ label, answer }).eq("id", id).eq("client_id", client.id)
    : await supabase.from("menu_items").insert({ client_id: client.id, label, answer, sort: Date.now() % 1_000_000_000 });
  done(client.slug, "/ia", error ? "Não foi possível salvar a opção." : `Opção “${label}” salva no menu.`);
}

export async function deleteMenuItem(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("menu_items").delete().eq("id", str(form, "id", 40)).eq("client_id", client.id);
  done(client.slug, "/ia", "Opção removida do menu.");
}

// Arrastar para reordenar (sem redirecionar a página, para não perder o arraste em andamento).
export async function reorderMenuItems(slug: string, ids: string[]) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) return;
  const { data: perms } = await supabase.rpc("my_perms", { target: client.id });
  const list = (perms as string[] | null) ?? [];
  if (!list.includes("*") && !list.includes("configuracoes")) return;
  await Promise.all(ids.map((id, i) => supabase.from("menu_items").update({ sort: i }).eq("id", id).eq("client_id", client.id)));
  revalidatePath(`/c/${slug}/configuracoes/ia`);
}
