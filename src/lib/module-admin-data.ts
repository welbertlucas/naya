import "server-only";
import { createClient } from "@/lib/supabase/server";
import { parseEnforcement, type Enforcement } from "@/lib/module-access";
import type { ModuleRow } from "@/lib/module-admin";

// Leitura para o Painel Naya, com a sessão da equipe (a RLS só devolve para quem é is_staff()).
export type EventRow = { id: string; module_key: string; action: string; reason: string | null; summary: Record<string, unknown> | null; created_at: string };
export type CompanyModules = {
  client: { id: string; name: string; slug: string };
  enforcement: Enforcement;
  rows: ModuleRow[];
  futureAppointments: number;
  queuedTasks: number;
  events: EventRow[];
};

export async function futureAgendaImpact(clientId: string) {
  const supabase = await createClient();
  const [appts, tasks] = await Promise.all([
    supabase.from("appointments").select("id", { count: "exact", head: true }).eq("client_id", clientId).in("status", ["marcado", "confirmado"]).gt("starts_at", new Date().toISOString()),
    supabase.from("automation_runs").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("status", "agendado").not("appointment_id", "is", null),
  ]);
  return { futureAppointments: appts.count ?? 0, queuedTasks: tasks.count ?? 0 };
}

export async function getCompanyModules(slug: string): Promise<CompanyModules | null> {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, name, slug, module_enforcement").eq("slug", slug).maybeSingle();
  if (!client) return null;
  const [{ data: rows }, { data: events }, impact] = await Promise.all([
    supabase.from("client_modules").select("module_key, status, valid_until").eq("client_id", client.id),
    supabase.from("client_module_events").select("id, module_key, action, reason, summary, created_at").eq("client_id", client.id).neq("action", "shadow_block").order("created_at", { ascending: false }).limit(20),
    futureAgendaImpact(client.id),
  ]);
  return { client: { id: client.id, name: client.name, slug: client.slug }, enforcement: parseEnforcement(client.module_enforcement), rows: (rows ?? []) as ModuleRow[], events: (events ?? []) as EventRow[], ...impact };
}
