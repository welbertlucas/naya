"use server";

import { redirect } from "next/navigation";
import { normalizeBrPhone } from "@/lib/phone";
import { rewardText } from "@/lib/referrals";
import { createAdminClient } from "@/lib/supabase/admin";

// Cadastro de quem chegou pelo link de indicação (portado do Motriz). Vira contato com origem "indicação",
// ligado a quem indicou; a equipe recebe um lembrete no Radar para falar com a pessoa.
export async function joinReferral(form: FormData) {
  const code = String(form.get("code") ?? "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 30);
  const back = (q: string): never => redirect(`/indicacao/${code}?${q}`);
  if (String(form.get("site") ?? "")) back("ok=1"); // campo escondido: robô
  const name = String(form.get("nome") ?? "").trim().slice(0, 120);
  const phone = normalizeBrPhone(String(form.get("whatsapp") ?? ""));
  if (!name || !phone) back("erro=dados");
  if (form.get("aceite") !== "on") back("erro=aceite");

  const admin = createAdminClient();
  const { data: ref } = await admin.from("referrers").select("id, client_id, program_id, contact_id, active, referral_programs:referral_programs!referrers_program_id_fkey(*, friend:offerings!referral_programs_friend_reward_offering_id_fkey(name))").eq("code", code).maybeSingle();
  const program = ref?.referral_programs as unknown as { id: string; active: boolean; name: string; friend_reward_type: string | null; friend_reward_value: number | null; friend_reward_description: string | null; reward_valid_days: number | null; friend: { name: string } | null } | null;
  if (!ref || !ref.active || !program?.active) back("erro=link");

  // O indicado já existe? (mesmo telefone)
  const { data: found } = await admin.from("contacts").select("id").eq("client_id", ref!.client_id).eq("phone", phone).maybeSingle();
  let contactId = found?.id as string | undefined;
  if (contactId === ref!.contact_id) back("erro=proprio");
  let invalid: string | null = null;
  if (contactId) {
    const { count } = await admin.from("appointments").select("id", { count: "exact", head: true }).eq("contact_id", contactId).eq("status", "compareceu");
    if (count) invalid = "já era cliente";
    const { data: dup } = await admin.from("referrals").select("id").eq("client_id", ref!.client_id).eq("referred_contact_id", contactId).maybeSingle();
    if (dup) back("ok=1");
  } else {
    const { data: created } = await admin.from("contacts").insert({
      client_id: ref!.client_id, name, phone, source: "indicacao", consent_at: new Date().toISOString(), consent_channel: "indicacao",
    }).select("id").single();
    contactId = created?.id;
    if (!contactId) back("erro=salvar");
  }

  const { data: referral } = await admin.from("referrals").insert({
    client_id: ref!.client_id, program_id: program!.id, referrer_id: ref!.id, referred_contact_id: contactId, source: "link",
    status: invalid ? "invalida" : "lead", invalid_reason: invalid,
  }).select("id").single();
  if (referral && !invalid) {
    if (program!.friend_reward_type) {
      await admin.from("referral_rewards").insert({
        client_id: ref!.client_id, referral_id: referral.id, beneficiary: "indicado", contact_id: contactId,
        description: rewardText(program!.friend_reward_type, program!.friend_reward_value, program!.friend?.name ?? null, program!.friend_reward_description),
        value: program!.friend_reward_type === "desconto_valor" ? program!.friend_reward_value : null,
        expires_on: program!.reward_valid_days ? new Date(Date.now() + program!.reward_valid_days * 86400000).toISOString().slice(0, 10) : null,
      });
    }
    await admin.from("crm_tasks").insert({
      client_id: ref!.client_id, contact_id: contactId, kind: "contato_equipe", reason: "Indicação nova",
      message: `${name} chegou pela indicação (código ${code}). Falar com a pessoa e oferecer o presente de boas-vindas.`, created_by_name: "Indicações",
    });
  }
  back("ok=1");
}
