import "server-only";
import { createClient } from "@/lib/supabase/server";

export type MeetingMinutes = {
  id: string; client_id: string; title: string; content: string;
  created_by: string | null; created_by_name: string | null; created_at: string;
  updated_by_name: string | null; updated_at: string | null;
};

export async function listAtas(clientId: string, limit = 100) {
  const supabase = await createClient();
  const { data } = await supabase.from("meeting_minutes")
    .select("id, title, created_by, created_by_name, created_at, updated_by_name, updated_at")
    .eq("client_id", clientId).order("created_at", { ascending: false }).limit(limit);
  return (data ?? []) as Omit<MeetingMinutes, "content" | "client_id">[];
}

export async function getAta(clientId: string, id: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("meeting_minutes").select("*").eq("client_id", clientId).eq("id", id).maybeSingle();
  return data as MeetingMinutes | null;
}
