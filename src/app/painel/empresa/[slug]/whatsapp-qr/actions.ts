"use server";

import { redirect } from "next/navigation";
import { getUser, isStaff } from "@/lib/data";
import { parseDailyLimit } from "@/lib/bulk-send-rules";
import { createClient } from "@/lib/supabase/server";

const back = (slug: string, msg: string): never => redirect(`/painel/empresa/${encodeURIComponent(slug)}/whatsapp-qr?aviso=${encodeURIComponent(msg)}`);

// F60: só a equipe Naya muda o limite de envio em massa de um número de WhatsApp por QR (o banco também confere, pela RLS de channel_bulk_limits).
// A empresa e o número saem do banco (slug + id conferidos juntos), nunca só do formulário.
export async function setBulkLimit(slug: string, form: FormData) {
  if (!(await isStaff())) redirect("/painel?aviso=" + encodeURIComponent("Só a equipe Naya muda o limite do WhatsApp por QR."));
  const limit = parseDailyLimit(String(form.get("limite") ?? ""));
  if (limit === null) back(slug, "Informe um número de 0 a 1000.");
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) redirect("/painel?aviso=" + encodeURIComponent("Empresa não encontrada."));
  const channelId = String(form.get("canal") ?? "");
  const { data: channel } = await supabase.from("channels").select("id, name").eq("id", channelId).eq("client_id", client!.id).eq("kind", "whatsapp_gateway").maybeSingle();
  if (!channel) back(slug, "Número não encontrado nesta empresa.");
  const user = await getUser();
  const who = (user?.email as string | undefined) ?? "Equipe Naya";
  const { error } = await supabase.from("channel_bulk_limits").upsert(
    { channel_id: channel!.id, client_id: client!.id, daily_limit: limit, updated_at: new Date().toISOString(), updated_by_name: who },
    { onConflict: "channel_id" },
  );
  back(slug, error ? "Não foi possível salvar o limite." : limit === 0 ? `Pronto: envio em massa pausado em “${channel!.name}”.` : `Pronto: “${channel!.name}” manda até ${limit} mensagens de campanha por dia.`);
}
