"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CHANNELS, OBJECTIVES } from "@/lib/copies";
import { createClient } from "@/lib/supabase/server";

const str = (form: FormData, key: string, max = 300) => String(form.get(key) ?? "").trim().slice(0, max);

async function context(form: FormData) {
  const supabase = await createClient();
  const slug = str(form, "slug");
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, client, who: (me as string | null) ?? "Equipe" };
}
function done(slug: string, back: string, message: string): never {
  revalidatePath(`/c/${slug}/campanhas/legendas`);
  const safe = /^[\w=&%.:-]*$/.test(back) ? back : "";
  redirect(`/c/${slug}/campanhas/legendas?${safe ? `${safe}&` : ""}aviso=${encodeURIComponent(message)}`);
}

// Guarda uma legenda na biblioteca da empresa (para reaproveitar depois).
export async function saveCopy(form: FormData) {
  const { supabase, client, who } = await context(form);
  const body = str(form, "body", 2200);
  const objective = str(form, "objective", 30);
  const channel = str(form, "channel", 30);
  if (!body || !(objective in OBJECTIVES) || !(channel in CHANNELS)) done(client.slug, str(form, "back", 400), "Não foi possível salvar.");
  const { error } = await supabase.from("content_copies").insert({ client_id: client.id, objective, channel, title: str(form, "title", 120) || null, body, created_by_name: who });
  done(client.slug, str(form, "back", 400), error ? "Não foi possível salvar." : "Legenda salva na biblioteca.");
}

export async function deleteCopy(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("content_copies").delete().eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, str(form, "back", 400), "Legenda removida.");
}
