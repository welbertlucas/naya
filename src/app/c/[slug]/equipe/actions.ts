"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Chat da equipe: só entre colaboradores. As regras de acesso do banco decidem quem vê e escreve em cada grupo.

const str = (form: FormData, key: string, max = 60) => String(form.get(key) ?? "").trim().slice(0, max);
async function clientFor(slug: string) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  return { supabase, client };
}
function done(slug: string, query: string): never {
  revalidatePath(`/c/${slug}/equipe`);
  redirect(`/c/${slug}/equipe${query}`);
}

export type TeamMessage = { id: string; user_id: string | null; author_name: string | null; body: string; created_at: string };

export async function sendTeamMessage(slug: string, roomId: string, body: string): Promise<{ ok: true; message: TeamMessage } | { ok: false; error: string }> {
  const text = String(body ?? "").trim().slice(0, 4000);
  if (!text) return { ok: false, error: "Escreva a mensagem." };
  const { supabase, client } = await clientFor(slug);
  const { data, error } = await supabase.from("team_messages").insert({ client_id: client.id, room_id: roomId, body: text })
    .select("id, user_id, author_name, body, created_at").single();
  if (error || !data) return { ok: false, error: "Não foi possível enviar (você faz parte deste grupo?)." };
  await markRead(slug, roomId);
  return { ok: true, message: data };
}

export async function markRead(slug: string, roomId: string) {
  const { supabase, client } = await clientFor(slug);
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return;
  await supabase.from("team_reads").upsert({ client_id: client.id, room_id: roomId, user_id: auth.user.id, last_read_at: new Date().toISOString() });
}

export async function deleteTeamMessage(slug: string, id: string) {
  const { supabase, client } = await clientFor(slug);
  await supabase.from("team_messages").delete().eq("id", id).eq("client_id", client.id);
}

export async function createRoom(form: FormData) {
  const slug = str(form, "slug");
  const { supabase, client } = await clientFor(slug);
  const name = str(form, "name");
  if (!name) done(slug, `?aviso=${encodeURIComponent("Dê um nome ao grupo.")}`);
  const dept = str(form, "department_id", 40) || null;
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const { data, error } = await supabase.from("team_rooms").insert({ client_id: client.id, name, department_id: dept, created_by_name: (me as string | null) ?? "Equipe" }).select("id").single();
  if (error || !data) done(slug, `?aviso=${encodeURIComponent(error?.code === "23505" ? "Já existe um grupo com esse nome." : "Só o dono ou o gerente cria grupos.")}`);
  done(slug, `?g=${data.id}`);
}

export async function deleteRoom(form: FormData) {
  const slug = str(form, "slug");
  const { supabase, client } = await clientFor(slug);
  const { error } = await supabase.from("team_rooms").delete().eq("id", str(form, "id", 40)).eq("client_id", client.id).eq("is_general", false);
  done(slug, `?aviso=${encodeURIComponent(error ? "Não foi possível apagar o grupo." : "Grupo apagado.")}`);
}
