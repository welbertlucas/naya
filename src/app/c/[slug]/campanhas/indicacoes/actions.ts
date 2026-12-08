"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { addDaysISO } from "@/lib/csv";
import { cleanCode, DEFAULT_INVITE, FRIEND_TYPES, newCode, REWARD_TYPES, rewardText, TRIGGERS } from "@/lib/referrals";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

// Ações das Indicações (portado do Motriz, sem vendas). Permissão "campanhas" (o banco também confere).

const str = (form: FormData, key: string, max = 500) => String(form.get(key) ?? "").trim().slice(0, max);
const money = (v: string) => (v ? Number(v.replace(/[^\d,.]/g, "").replace(/\./g, "").replace(",", ".")) || null : null);

async function context(form: FormData) {
  const supabase = await createClient();
  const slug = str(form, "slug");
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Cliente não encontrado ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "campanhas" });
  if (!allowed) done(slug, "O seu perfil não tem acesso às campanhas.");
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, client, who: (me as string | null) ?? "Equipe" };
}
function done(slug: string, message: string, back = "campanhas/indicacoes"): never {
  revalidatePath(`/c/${slug}/campanhas`, "layout");
  redirect(`/c/${slug}/${back}${back.includes("?") ? "&" : "?"}aviso=${encodeURIComponent(message)}`);
}

export async function saveProgram(form: FormData) {
  const { supabase, client, who } = await context(form);
  const id = str(form, "id");
  const reward = str(form, "reward_type") as keyof typeof REWARD_TYPES;
  const friend = str(form, "friend_reward_type");
  const trigger = (str(form, "trigger") || "compareceu") as keyof typeof TRIGGERS;
  if (!(reward in REWARD_TYPES) || !(trigger in TRIGGERS)) done(client.slug, "Escolha a recompensa e quando ela é liberada.");
  const row = {
    name: str(form, "name", 120) || "Indique e ganhe",
    reward_type: reward, reward_value: money(str(form, "reward_value", 20)), reward_offering_id: str(form, "reward_offering_id") || null, reward_description: str(form, "reward_description", 200) || null,
    friend_reward_type: FRIEND_TYPES.includes(friend as never) ? friend : null, friend_reward_value: money(str(form, "friend_reward_value", 20)),
    friend_reward_offering_id: str(form, "friend_reward_offering_id") || null, friend_reward_description: str(form, "friend_reward_description", 200) || null,
    trigger,
    max_rewards: Number(str(form, "max_rewards", 5)) > 0 ? Number(str(form, "max_rewards", 5)) : null,
    reward_valid_days: Number(str(form, "reward_valid_days", 5)) > 0 ? Number(str(form, "reward_valid_days", 5)) : null,
    invite_message: str(form, "invite_message", 1000) || DEFAULT_INVITE, terms: str(form, "terms", 2000) || null,
  };
  if (["desconto_pct", "desconto_valor", "credito", "pontos"].includes(reward) && !row.reward_value) done(client.slug, "Informe o valor da recompensa.");
  if (reward === "servico" && !row.reward_offering_id && !row.reward_description) done(client.slug, "Escolha o serviço (ou descreva a recompensa).");
  const { error } = id
    ? await supabase.from("referral_programs").update(row).eq("id", id).eq("client_id", client.id)
    : await supabase.from("referral_programs").insert({ ...row, client_id: client.id, created_by_name: who });
  done(client.slug, error ? "Não foi possível salvar as regras." : id ? "Regras atualizadas." : "Programa criado! Agora escolha quem vai indicar.");
}

export async function toggleProgram(form: FormData) {
  const { supabase, client } = await context(form);
  const { error } = await supabase.from("referral_programs").update({ active: str(form, "active") === "true" }).eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, error ? "Não foi possível mudar o programa." : str(form, "active") === "true" ? "Programa ligado." : "Programa pausado: os links param de aceitar indicações.");
}

// Tornar contatos indicadores (um, os promotores do NPS ou todos que já foram atendidos).
export async function addReferrers(form: FormData) {
  const { supabase, client, who } = await context(form);
  const program = str(form, "program");
  const group = str(form, "group");
  let ids = form.getAll("contact").map(String).filter(Boolean);
  if (group === "promotores") {
    const { data } = await supabase.from("nps_responses").select("contact_id").eq("client_id", client.id).gte("score", 9).not("contact_id", "is", null).limit(5000);
    ids = [...new Set((data ?? []).map((x) => x.contact_id as string))];
  } else if (group === "clientes") {
    // Fato derivado (quem já foi atendido): lido com a chave do servidor, porque quem tem só "campanhas" não lê a Agenda linha a linha (M3). context() já conferiu empresa e permissão.
    const { data } = await createAdminClient().from("appointments").select("contact_id").eq("client_id", client.id).eq("status", "compareceu").limit(20000);
    ids = [...new Set((data ?? []).map((x) => x.contact_id as string))];
  }
  if (!ids.length) done(client.slug, "Nenhum contato para adicionar.", str(form, "back") || "campanhas/indicacoes");
  const { data: existing } = await supabase.from("referrers").select("contact_id").eq("program_id", program).in("contact_id", ids);
  const have = new Set((existing ?? []).map((x) => x.contact_id));
  const { data: contacts } = await supabase.from("contacts").select("id, name").eq("client_id", client.id).in("id", ids.filter((x) => !have.has(x)));
  let added = 0;
  for (const c of contacts ?? []) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const { error } = await supabase.from("referrers").insert({ client_id: client.id, program_id: program, contact_id: c.id, code: newCode(c.name), created_by_name: who });
      if (!error) { added++; break; }
    }
  }
  done(client.slug, `${added} ${plural(added, "indicador adicionado", "indicadores adicionados")}${have.size ? `; ${have.size} já eram` : ""}.`, str(form, "back") || "campanhas/indicacoes");
}

// Convite com o link de cada um (fila do Radar), com as variáveis já preenchidas.
export async function inviteReferrers(form: FormData) {
  const { supabase, client, who } = await context(form);
  const program = str(form, "program");
  const onlyNew = form.get("only_new") === "on";
  const { data: p } = await supabase.from("referral_programs").select("invite_message").eq("id", program).eq("client_id", client.id).maybeSingle();
  let q = supabase.from("referrers").select("id, contact_id, contacts:contacts!referrers_contact_id_fkey(opted_out_at)").eq("program_id", program).eq("active", true);
  if (onlyNew) q = q.is("invited_at", null);
  const { data: list } = await q.limit(2000);
  const targets = (list ?? []).filter((r) => !(r.contacts as unknown as { opted_out_at: string | null } | null)?.opted_out_at);
  if (!targets.length) done(client.slug, "Ninguém para convidar agora.");
  const { contactVars, renderTemplate } = await import("@/lib/templates");
  const vars = await contactVars(client.id, targets.map((r) => r.contact_id), { referral: true });
  const { error } = await supabase.from("crm_tasks").insert(targets.map((r) => ({
    client_id: client.id, contact_id: r.contact_id, kind: "mensagem_ia", reason: "Convite para indicar",
    message: renderTemplate(p?.invite_message || DEFAULT_INVITE, vars.get(r.contact_id) ?? {}), created_by_name: who,
  })));
  if (!error) await supabase.from("referrers").update({ invited_at: new Date().toISOString() }).in("id", targets.map((r) => r.id));
  done(client.slug, error ? "Não foi possível colocar os convites na fila." : `${targets.length} ${plural(targets.length, "convite", "convites")} na fila do Radar, cada um com o próprio link. ${plural(targets.length, "Sai", "Saem")} pelo canal de cada cliente quando os canais estiverem conectados.`);
}

// Indicação registrada pela equipe (o indicado chegou por telefone, balcão, conversa...).
export async function registerReferral(form: FormData) {
  const { supabase, client, who } = await context(form);
  const referrerId = str(form, "referrer");
  const contactId = str(form, "contact");
  const { data: ref } = await supabase.from("referrers").select("id, program_id, contact_id").eq("id", referrerId).eq("client_id", client.id).maybeSingle();
  if (!ref || !contactId) done(client.slug, "Escolha quem indicou e quem foi indicado.");
  if (ref!.contact_id === contactId) done(client.slug, "A pessoa não pode indicar a si mesma.");
  const { data: p } = await supabase.from("referral_programs").select("friend_reward_type, friend_reward_value, friend_reward_description, reward_valid_days, friend:offerings!referral_programs_friend_reward_offering_id_fkey(name)").eq("id", ref!.program_id).maybeSingle();
  // Fato derivado ("já era cliente"), pela chave do servidor e preso à empresa: sem isso, quem tem só "campanhas" (M3) veria zero e registraria cliente antigo como lead.
  const { count } = await createAdminClient().from("appointments").select("id", { count: "exact", head: true }).eq("client_id", client.id).eq("contact_id", contactId).eq("status", "compareceu");
  const { data: referral, error } = await supabase.from("referrals").insert({
    client_id: client.id, program_id: ref!.program_id, referrer_id: ref!.id, referred_contact_id: contactId, source: "manual",
    status: count ? "invalida" : "lead", invalid_reason: count ? "já era cliente" : null, created_by_name: who,
  }).select("id").single();
  if (error) done(client.slug, "Esse contato já tem uma indicação registrada.");
  if (!count && p?.friend_reward_type && referral) {
    await supabase.from("referral_rewards").insert({
      client_id: client.id, referral_id: referral.id, beneficiary: "indicado", contact_id: contactId,
      description: rewardText(p.friend_reward_type, p.friend_reward_value, (p.friend as unknown as { name: string } | null)?.name ?? null, p.friend_reward_description),
      value: p.friend_reward_type === "desconto_valor" ? p.friend_reward_value : null,
      expires_on: p.reward_valid_days ? addDaysISO(p.reward_valid_days) : null,
    });
  }
  done(client.slug, count ? "Registrada, mas não vale: o contato já era cliente." : "Indicação registrada.");
}

export async function setRewardStatus(form: FormData) {
  const { supabase, client, who } = await context(form);
  const status = str(form, "status") === "cancelado" ? "cancelado" : "resgatado";
  await supabase.from("referral_rewards").update({ status, redeemed_at: new Date().toISOString(), redeemed_by_name: who }).eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, status === "resgatado" ? "Recompensa marcada como entregue." : "Recompensa cancelada.", str(form, "back") || "campanhas/indicacoes");
}

export async function toggleReferrer(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("referrers").update({ active: str(form, "active") === "true" }).eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, str(form, "active") === "true" ? "Link reativado." : "Link desativado.", str(form, "back") || "campanhas/indicacoes");
}

// Código do link escolhido pela equipe (ex.: CARLA-LUME). Precisa ser único.
export async function updateReferrerCode(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id");
  const code = cleanCode(str(form, "code", 60));
  if (code.length < 3) done(client.slug, "Use pelo menos 3 letras ou números no código.", `campanhas/indicacoes/${id}`);
  const { error } = await supabase.from("referrers").update({ code }).eq("id", id).eq("client_id", client.id);
  done(client.slug, error ? "Esse código já está em uso. Escolha outro." : `Link atualizado: ${code}. O link antigo deixa de funcionar.`, `campanhas/indicacoes/${id}`);
}
