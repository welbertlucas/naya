"use server";

import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { bookingConfig, daySlots, HOLD_MINUTES, spIso } from "@/lib/booking";
import { normalizeBrPhone } from "@/lib/phone";
import { createAdminClient } from "@/lib/supabase/admin";

// Agendamento feito pelo próprio cliente na página pública (portado do Motriz, sem sinal por Pix).
const COOKIE = "naya_reserva";
const read = (form: FormData, k: string) => String(form.get(k) ?? "");

async function myToken() {
  const jar = await cookies();
  let token = jar.get(COOKIE)?.value;
  if (!token || !/^[a-f0-9-]{36}$/.test(token)) {
    token = randomUUID();
    jar.set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: true, maxAge: 60 * 60, path: "/agendar" });
  }
  return token;
}

// Segura o horário por alguns minutos enquanto a pessoa preenche os dados.
export async function holdSlot(form: FormData) {
  const slug = read(form, "slug"), s = read(form, "s"), p = read(form, "p"), d = read(form, "d"), h = read(form, "h");
  const back = (extra: Record<string, string>): never => redirect(`/agendar/${slug}?${new URLSearchParams({ s, p, d, h, ...extra })}`);
  const cfg = await bookingConfig(slug);
  if (!cfg?.settings.enabled) redirect(`/agendar/${slug}`);
  const token = await myToken();
  const slot = (await daySlots(cfg!, s, d, p || null, token)).find((x) => x.time === h);
  if (!slot || slot.held || !slot.professionalId) back({ h: "", erro: "ocupado" });
  const offering = cfg!.offerings.find((o) => o.id === s)!;
  const admin = createAdminClient();
  await admin.from("booking_holds").delete().eq("token", token);
  const starts = spIso(d, h);
  await admin.from("booking_holds").insert({
    client_id: cfg!.client.id, professional_id: slot!.professionalId, starts_at: starts,
    ends_at: new Date(Date.parse(starts) + offering.duration * 60000).toISOString(), token,
    expires_at: new Date(Date.now() + HOLD_MINUTES * 60000).toISOString(),
  });
  back({ reserva: "1" });
}

export async function bookOnline(form: FormData) {
  const slug = read(form, "slug"), s = read(form, "s"), p = read(form, "p"), d = read(form, "d"), h = read(form, "h");
  const back = (erro: string): never => redirect(`/agendar/${slug}?${new URLSearchParams({ s, p, d, h, erro })}`);
  if (read(form, "site")) back("dados"); // campo escondido: robô
  const cfg = await bookingConfig(slug);
  if (!cfg?.settings.enabled) redirect(`/agendar/${slug}`);
  const name = read(form, "nome").trim().slice(0, 120);
  const phone = normalizeBrPhone(read(form, "whatsapp"));
  if (!name || !phone) back("dados");
  if (form.get("aceite") !== "on") back("aceite");
  const offering = cfg!.offerings.find((o) => o.id === s);
  if (!offering || !/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{2}:\d{2}$/.test(h)) back("horario");
  const token = await myToken();
  const admin = createAdminClient();
  const starts = spIso(d, h);
  // Usa a reserva desta pessoa (se ainda valer) ou confere se o horário continua livre.
  const { data: hold } = await admin.from("booking_holds").select("professional_id").eq("token", token).eq("starts_at", starts).gt("expires_at", new Date().toISOString()).maybeSingle();
  const slot = hold ? { professionalId: hold.professional_id as string } : (await daySlots(cfg!, s, d, p || null, token)).find((x) => x.time === h && !x.held);
  if (!slot?.professionalId) back("ocupado");

  const { data: found } = await admin.from("contacts").select("id").eq("client_id", cfg!.client.id).eq("phone", phone).maybeSingle();
  let contactId = found?.id as string | undefined;
  if (!contactId) {
    const { data: created } = await admin.from("contacts").insert({
      client_id: cfg!.client.id, name, phone, source: "site", consent_at: new Date().toISOString(), consent_channel: "agendamento online",
    }).select("id").single();
    contactId = created?.id;
    if (!contactId) back("erro");
  }
  // No máximo 3 horários futuros marcados pela página por pessoa (evita abuso).
  const { count } = await admin.from("appointments").select("id", { count: "exact", head: true }).eq("contact_id", contactId).eq("source", "online").neq("status", "cancelado").gt("starts_at", new Date().toISOString());
  if ((count ?? 0) >= 3) back("limite");

  const { data: appt, error } = await admin.from("appointments").insert({
    client_id: cfg!.client.id, contact_id: contactId, professional_id: slot!.professionalId, offering_id: offering!.id,
    starts_at: starts, ends_at: new Date(Date.parse(starts) + offering!.duration * 60000).toISOString(),
    status: cfg!.settings.needsApproval ? "pendente" : "marcado", source: "online", created_by_name: "Agendamento online", price: offering!.price,
    notes: read(form, "obs").trim().slice(0, 500) || null,
  }).select("id").single();
  await admin.from("booking_holds").delete().eq("token", token);
  if (error?.code === "23P01" || error?.message?.includes("exclusion")) back("ocupado");
  if (error || !appt) back("erro");
  await admin.from("crm_tasks").insert({
    client_id: cfg!.client.id, contact_id: contactId, kind: "contato_equipe", reason: "Agendamento online",
    message: `${name} ${cfg!.settings.needsApproval ? "pediu" : "marcou"} ${offering!.name} para ${d.split("-").reverse().join("/")} às ${h} pela página de agendamento${cfg!.settings.needsApproval ? " (esperando aprovação)" : ""}.`,
    created_by_name: "Agendamento online",
  });
  redirect(`/agendar/${slug}/confirmado/${appt!.id}`);
}
