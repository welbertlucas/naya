"use server";

import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";

// Grava a resposta da pesquisa (página pública, sem login). Só uma resposta por link; tudo preso à empresa do convite.
export async function submitSurvey(form: FormData) {
  const token = String(form.get("token") ?? "");
  const rawScore = String(form.get("score") ?? "").trim();
  const score = rawScore === "" ? NaN : Number(rawScore); // sem nota não vira 0 (Number("") e Number(null) dão 0)
  if (!/^[0-9a-f]{64}$/.test(token)) redirect("/");
  if (!Number.isInteger(score) || score < 0 || score > 10) redirect(`/pesquisa/${token}`);
  const admin = createAdminClient();
  const { data: invite } = await admin.from("nps_invites")
    .select("id, client_id, contact_id, conversation_id, professional_id, channel, answered_at, professionals:professionals!nps_invites_professional_id_fkey(name)")
    .eq("token", token).maybeSingle();
  if (!invite || invite.answered_at) redirect(`/pesquisa/${token}?enviado=1`);

  // Marca como respondido só se ainda não estava (evita duas respostas ao mesmo tempo).
  const { data: claimed } = await admin.from("nps_invites").update({ answered_at: new Date().toISOString() }).eq("id", invite.id).is("answered_at", null).select("id");
  if (!claimed?.length) redirect(`/pesquisa/${token}?enviado=1`);
  const { data: response } = await admin.from("nps_responses").insert({
    client_id: invite.client_id, contact_id: invite.contact_id, conversation_id: invite.conversation_id, professional_id: invite.professional_id,
    score, comment: String(form.get("comment") ?? "").trim().slice(0, 1000) || null, channel: invite.channel,
  }).select("id").single();
  if (response) {
    await admin.from("nps_invites").update({ response_id: response.id }).eq("id", invite.id);
    const { data: points } = await admin.from("nps_touchpoints").select("id, name, asks_professional").eq("client_id", invite.client_id).eq("active", true);
    const pro = (invite.professionals as unknown as { name: string } | null)?.name ?? null;
    const answers = (points ?? [])
      .filter((t) => !t.asks_professional || pro)
      .map((t) => ({ t, v: form.get(`tp_${t.id}`) }))
      .filter(({ v }) => v !== null && v !== "")
      .map(({ t, v }) => ({ client_id: invite.client_id, response_id: response.id, touchpoint_id: t.id, label: t.asks_professional ? pro! : t.name, score: Number(v) }))
      .filter((a) => Number.isInteger(a.score) && a.score >= 0 && a.score <= 10);
    if (answers.length) await admin.from("nps_answers").insert(answers);
  }
  redirect(`/pesquisa/${token}?enviado=1`);
}
