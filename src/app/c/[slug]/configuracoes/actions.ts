"use server";

import { parseBudgetCents } from "@/lib/ai-budget";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { aiKeys } from "@/lib/ai";
import { AI_PROVIDERS, type AiProvider, isProvider, PROVIDER_LABEL } from "@/lib/ai-prompt";
import { telegramDeleteWebhook, telegramGetMe, telegramSetWebhook, validTelegramToken } from "@/lib/channels/telegram";
import { validWhatsAppId, validWhatsAppToken, whatsappPhoneInfo, whatsappSubscribe } from "@/lib/channels/whatsapp";
import { ownMediaUrl } from "@/lib/media";
import { MENU_OPTIONS } from "@/lib/reply";
import { decrypt, encrypt } from "@/lib/secrets";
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
      name: str(form, "name", 80), segment: str(form, "segment", 30), timezone: str(form, "timezone", 40), city: str(form, "city", 80),
      cnpj, cep, street: str(form, "street", 120), street_number: str(form, "street_number", 20), complement: str(form, "complement", 80),
      neighborhood: str(form, "neighborhood", 80), phone, email, opened_on: /^\d{4}-\d{2}-\d{2}$/.test(opened) ? opened : "",
    },
  });
  done(client.slug, "", error ? "Não foi possível salvar." : "Dados da empresa salvos.");
}

export async function saveService(form: FormData) {
  const { supabase, client } = await context(form);
  const days = form.getAll("days").map(Number).filter((d) => d >= 0 && d <= 6);
  const review = str(form, "google_review_url", 300);
  const { error } = await supabase.from("client_settings").update({
    assistant_name: str(form, "assistant_name", 40) || "Naya",
    booking_days: days.length ? days : [1, 2, 3, 4, 5],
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
  const emailEnabled = form.get("lead_email_enabled") === "on";
  const lead = error ? null : await supabase.from("client_settings").update({
    lead_name_at: ["primeira", "segunda", "nunca"].includes(nameAt) ? nameAt : "segunda",
    lead_phone_at: ["sempre", "agendar", "nunca"].includes(phoneAt) ? phoneAt : "agendar",
    lead_email_enabled: emailEnabled,
    lead_email_required: emailEnabled && form.get("lead_email_required") === "on",
  }).eq("client_id", client.id);
  done(client.slug, "/atendimento", error ? "Não foi possível salvar." : lead?.error ? "Atendimento e agenda salvos. O cadastro do cliente ainda não pode ser salvo (falta atualizar o banco)." : "Atendimento e agenda salvos.");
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
  const { error } = await supabase.from("notification_targets").insert({ client_id: client.id, user_id: auth.user?.id ?? null, kind: "email", address: email, daily_summary: true, urgent: form.get("urgent") === "on" });
  done(client.slug, "/resumo", error ? "Não foi possível adicionar." : `${email} vai receber o resumo.`);
}

export async function removeSummaryEmail(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("notification_targets").delete().eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, "/resumo", "E-mail removido.");
}

export async function saveAi(form: FormData) {
  const { supabase, client } = await context(form);
  const main = str(form, "chat_provider");
  const provider = isProvider(main) ? main : "sistema";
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
  const fallback = AI_PROVIDERS.filter((p) => p !== provider && form.getAll("fallback").includes(p));
  const models = Object.fromEntries(AI_PROVIDERS.map((p) => [p, str(form, `model_${p}`, 80)]).filter(([, m]) => m));
  const { data: before } = await supabase.from("ai_settings").select("chat_provider, provider_models").eq("client_id", client.id).maybeSingle();
  // Trocou a IA principal ou o modelo dela: vale rodar a Prova do Cérebro.
  const changedAi = provider !== "sistema" && (before?.chat_provider !== provider || (before?.provider_models as Record<string, string> | null)?.[provider] !== models[provider]);

  const { error } = await supabase.from("ai_settings").update({
    chat_provider: provider, chat_model: null, provider_models: models, fallback, suggestion_mode: form.get("suggestion_mode") === "on",
    assistant_ai: form.get("assistant_ai") === "on",
    report_ai: form.get("report_ai") === "on",
    voice_reply: form.get("voice_reply") === "on",
    voice_gender: "feminina",
    reply_mode: str(form, "reply_mode") === "ia_primeiro" ? "ia_primeiro" : "cerebro_primeiro",
    languages: ["pt", ...form.getAll("languages").map(String).filter((l) => l === "en" || l === "es" || l === "outros")],
    own_key: provider !== "sistema" && saved.has(provider), updated_at: now,
  }).eq("client_id", client.id);
  // Teto diário: campo vazio, texto inválido ou negativo mantém o valor atual; só um zero digitado desliga a IA.
  const cents = parseBudgetCents(str(form, "budget", 20));
  if (cents !== null) await supabase.rpc("set_ai_budget", { target: client.id, cents });
  const missing = [provider, ...fallback].filter((p): p is AiProvider => isProvider(p) && !saved.has(p));
  done(client.slug, "/ia", error ? "Não foi possível salvar."
    : missing.length ? `Salvo, mas falta a chave de: ${missing.map((p) => PROVIDER_LABEL[p]).join(", ")}. Sem chave, essa IA é pulada.`
    : changedAi ? "Inteligência artificial salva. Você trocou a IA: rode a Prova do Cérebro (Cérebro → Prova) para conferir as respostas."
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


// Canais: Telegram ------------------------------------------------------------------------
// O token do bot vai criptografado para a tabela que só o servidor lê; a senha do webhook é gerada aqui.
export async function connectTelegram(form: FormData) {
  const { client } = await context(form);
  const token = str(form, "token", 100).replace(/\s/g, "");
  if (!validTelegramToken(token)) done(client.slug, "/canais", "Esse token não parece do BotFather. Copie a linha inteira, no formato 123456789:ABC…");
  const me = await telegramGetMe(token);
  if (!me.ok || !me.result) done(client.slug, "/canais", "O Telegram recusou o token. Confira se copiou certo ou gere outro no BotFather (/token).");
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  if (!site.startsWith("https://")) done(client.slug, "/canais", "O endereço do sistema precisa ser https para o Telegram. Fale com a equipe Naya.");

  const admin = createAdminClient();
  const external = `tg-${me.result.id}`;
  const { data: existing } = await admin.from("channels").select("id, client_id").eq("kind", "telegram").eq("external_id", external).maybeSingle();
  if (existing && existing.client_id !== client.id) done(client.slug, "/canais", "Esse bot já está conectado em outra empresa. Crie um bot novo no BotFather para esta.");
  const row = { name: `@${me.result.username}`, status: "conectado", active: true };
  const channelId = existing?.id
    ?? (await admin.from("channels").insert({ client_id: client.id, kind: "telegram", external_id: external, ...row }).select("id").single()).data?.id;
  if (!channelId) done(client.slug, "/canais", "Não foi possível salvar o canal.");
  if (existing) await admin.from("channels").update(row).eq("id", channelId);

  const secret = randomBytes(32).toString("hex");
  const now = new Date().toISOString();
  await admin.from("secrets").upsert([
    { client_id: client.id, owner_kind: "channel", owner_id: channelId, name: "bot_token", value_enc: encrypt(token), updated_at: now },
    { client_id: client.id, owner_kind: "channel", owner_id: channelId, name: "webhook_secret", value_enc: encrypt(secret), updated_at: now },
  ], { onConflict: "client_id,owner_kind,owner_id,name" });
  const hook = await telegramSetWebhook(token, `${site}/api/webhooks/telegram/${channelId}`, secret);
  if (!hook.ok) {
    await admin.from("channels").update({ status: "erro" }).eq("id", channelId);
    done(client.slug, "/canais", `O Telegram não aceitou o endereço da Naya (${hook.description ?? "erro"}). Tente de novo em instantes.`);
  }
  done(client.slug, "/canais", `Telegram conectado: @${me.result.username}. Mande um “oi” para o bot para testar.`);
}

export async function disconnectTelegram(form: FormData) {
  const { client } = await context(form);
  const admin = createAdminClient();
  const id = str(form, "id", 40);
  const { data: channel } = await admin.from("channels").select("id").eq("id", id).eq("client_id", client.id).eq("kind", "telegram").maybeSingle();
  if (!channel) done(client.slug, "/canais", "Canal não encontrado.");
  const { data: tok } = await admin.from("secrets").select("value_enc").eq("owner_kind", "channel").eq("owner_id", channel.id).eq("name", "bot_token").maybeSingle();
  const token = decrypt(tok?.value_enc);
  if (token) await telegramDeleteWebhook(token).catch(() => undefined);
  await admin.from("secrets").delete().eq("client_id", client.id).eq("owner_kind", "channel").eq("owner_id", channel.id);
  await admin.from("channels").update({ status: "desconectado" }).eq("id", channel.id);
  done(client.slug, "/canais", "Telegram desconectado. As conversas continuam guardadas.");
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

// Canais: chat do site -------------------------------------------------------------------
const hostOf = (line: string) => {
  const t = line.trim().toLowerCase();
  if (!t) return null;
  try { return new URL(t.includes("://") ? t : `https://${t}`).hostname.replace(/^www\./, ""); } catch { return null; }
};

export async function enableSiteChat(form: FormData) {
  const { client } = await context(form);
  const admin = createAdminClient();
  const { data: existing } = await admin.from("channels").select("id").eq("client_id", client.id).eq("kind", "site").like("external_id", "site-%").maybeSingle();
  if (existing) await admin.from("channels").update({ status: "conectado", active: true }).eq("id", existing.id);
  else await admin.from("channels").insert({ client_id: client.id, kind: "site", name: "Chat do site", external_id: `site-${randomBytes(8).toString("hex")}`, status: "conectado", settings: { color: "#6d4aff", allowed_sites: [] } });
  done(client.slug, "/canais", "Chat do site ligado. Copie o código e cole no seu site.");
}

export async function saveSiteChat(form: FormData) {
  const { client } = await context(form);
  const sites = [...new Set(str(form, "allowed_sites", 2000).split(/[\n,]/).map(hostOf).filter((h): h is string => !!h))].slice(0, 20);
  const color = /^#[0-9a-fA-F]{6}$/.test(str(form, "color")) ? str(form, "color") : "#6d4aff";
  const { error } = await createAdminClient().from("channels").update({ settings: { allowed_sites: sites, color, title: str(form, "title", 60) || null, prechat: form.get("prechat") === "on" } })
    .eq("id", str(form, "id", 40)).eq("client_id", client.id).eq("kind", "site");
  revalidatePath("/demo"); // a demonstração mostra o chat da empresa de exemplo
  done(client.slug, "/canais", error ? "Não foi possível salvar." : sites.length ? `Chat do site salvo. Sites autorizados: ${sites.join(", ")}.` : "Chat do site salvo. Atenção: sem sites autorizados, qualquer site pode mostrar o seu chat.");
}

export async function disableSiteChat(form: FormData) {
  const { client } = await context(form);
  await createAdminClient().from("channels").update({ status: "desconectado" }).eq("id", str(form, "id", 40)).eq("client_id", client.id).eq("kind", "site");
  done(client.slug, "/canais", "Chat do site desligado. O botão some do seu site; as conversas continuam guardadas.");
}
