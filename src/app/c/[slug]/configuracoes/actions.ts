"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { encrypt } from "@/lib/secrets";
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
  const deposit = form.get("deposit_enabled") === "on";
  const pix = str(form, "pix_key", 120);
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
    deposit_enabled: deposit && !!pix,
    deposit_type: str(form, "deposit_type") === "valor" ? "valor" : "pct",
    deposit_value: Math.max(0, Number(str(form, "deposit_value").replace(",", ".")) || 0),
    pix_key: pix || null,
    pix_name: str(form, "pix_name", 25) || null,
    pix_city: str(form, "pix_city", 15) || null,
    google_review_url: /^https:\/\//.test(review) ? review : null,
    review_min_score: int(str(form, "review_min_score"), 7, 10, 9),
    agenda_view: ["dia", "semana", "grade", "mes", "profissionais"].includes(str(form, "agenda_view")) ? str(form, "agenda_view") : "semana",
    weather_enabled: form.get("weather_enabled") === "on",
    updated_at: new Date().toISOString(),
  }).eq("client_id", client.id);
  done(client.slug, "/atendimento", error ? "Não foi possível salvar." : deposit && !pix ? "Salvo. Para cobrar sinal, informe a chave Pix." : "Atendimento e agenda salvos.");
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

const PROVIDERS = ["sistema", "anthropic", "openai", "google"];
export async function saveAi(form: FormData) {
  const { supabase, client } = await context(form);
  const provider = PROVIDERS.includes(str(form, "chat_provider")) ? str(form, "chat_provider") : "sistema";
  const key = str(form, "api_key", 300);
  const { error } = await supabase.from("ai_settings").update({
    chat_provider: provider, chat_model: str(form, "chat_model", 80) || null, suggestion_mode: form.get("suggestion_mode") === "on",
    own_key: provider !== "sistema" && (!!key || form.get("keep_key") === "1"), updated_at: new Date().toISOString(),
  }).eq("client_id", client.id);
  await supabase.rpc("set_ai_budget", { target: client.id, cents: Math.round(Number(str(form, "budget").replace(",", ".")) * 100) || 0 });
  // A chave vai criptografada para a tabela de segredos, que só o servidor lê.
  if (key && provider !== "sistema") {
    await createAdminClient().from("secrets").upsert(
      { client_id: client.id, owner_kind: "ai", owner_id: null, name: provider, value_enc: encrypt(key), updated_at: new Date().toISOString() },
      { onConflict: "client_id,owner_kind,owner_id,name" },
    );
  }
  done(client.slug, "/ia", error ? "Não foi possível salvar." : "Inteligência artificial salva.");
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
