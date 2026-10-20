import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { ReadinessInput } from "@/lib/agenda-ui";

// Lê os cadastros da empresa (com a sessão de quem está logado, sob as regras de acesso) para o "Agenda pronta?".
// Só leitura. Mesmos filtros de lib/booking.ts: serviço ativo e agendável, profissional ativo.
export async function loadReadinessInput(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string): Promise<ReadinessInput> {
  const [{ data: s }, { data: offerings }, { data: pros }, { data: links }] = await Promise.all([
    supabase.from("client_settings").select("booking_enabled, booking_needs_approval, booking_days, booking_open, booking_close").eq("client_id", clientId).maybeSingle(),
    supabase.from("offerings").select("id, name, duration_min").eq("client_id", clientId).eq("active", true).eq("bookable", true),
    supabase.from("professionals").select("id").eq("client_id", clientId).eq("active", true),
    supabase.from("professional_offerings").select("professional_id, offering_id").eq("client_id", clientId),
  ]);
  return {
    settings: s
      ? {
          days: (s.booking_days ?? []) as number[], open: String(s.booking_open ?? "09:00").slice(0, 5), close: String(s.booking_close ?? "18:00").slice(0, 5),
          bookingEnabled: !!s.booking_enabled, needsApproval: s.booking_needs_approval ?? true,
        }
      : null,
    offerings: (offerings ?? []).map((o) => ({ id: o.id as string, name: o.name as string, durationMin: (o.duration_min as number | null) ?? null })),
    professionals: (pros ?? []).map((p) => ({ id: p.id as string })),
    links: (links ?? []) as { professional_id: string; offering_id: string }[],
  };
}
