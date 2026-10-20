import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { ReadinessInput } from "@/lib/agenda-ui";
import { todayIso } from "@/lib/booking";
import type { Schedule } from "@/lib/schedule-rules";

// Lê os cadastros da empresa (com a sessão de quem está logado, sob as regras de acesso) para o "Agenda pronta?".
// Só leitura. Mesmos filtros de lib/booking.ts: serviço ativo e agendável, profissional ativo.
export async function loadReadinessInput(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string): Promise<ReadinessInput> {
  const [{ data: s }, { data: offerings }, { data: pros }, { data: links }, { data: weekly }, { data: exceptions }] = await Promise.all([
    supabase.from("client_settings").select("booking_enabled, booking_needs_approval, booking_days, booking_open, booking_close").eq("client_id", clientId).maybeSingle(),
    supabase.from("offerings").select("id, name, duration_min").eq("client_id", clientId).eq("active", true).eq("bookable", true),
    supabase.from("professionals").select("id").eq("client_id", clientId).eq("active", true),
    supabase.from("professional_offerings").select("professional_id, offering_id").eq("client_id", clientId),
    supabase.from("business_hours").select("weekday, is_open, open_time, close_time, book_from, book_until").eq("client_id", clientId),
    supabase.from("business_exceptions").select("day, kind, label, open_time, close_time, book_from, book_until").eq("client_id", clientId).gte("day", todayIso()).order("day"),
  ]);
  return {
    settings: s
      ? {
          days: (s.booking_days ?? []) as number[], open: String(s.booking_open ?? "09:00").slice(0, 5), close: String(s.booking_close ?? "18:00").slice(0, 5),
          bookingEnabled: !!s.booking_enabled, needsApproval: s.booking_needs_approval ?? true,
          weekly: (weekly ?? []).map((r) => ({ weekday: r.weekday as number, isOpen: !!r.is_open, open: r.open_time as string, close: r.close_time as string, bookFrom: (r.book_from as string | null) ?? null, bookUntil: (r.book_until as string | null) ?? null })),
        }
      : null,
    offerings: (offerings ?? []).map((o) => ({ id: o.id as string, name: o.name as string, durationMin: (o.duration_min as number | null) ?? null })),
    professionals: (pros ?? []).map((p) => ({ id: p.id as string })),
    links: (links ?? []) as { professional_id: string; offering_id: string }[],
    exceptions: (exceptions ?? []).map((e) => ({ day: e.day as string, kind: e.kind as "fechado" | "horario_especial", label: (e.label as string | null) ?? null, open: (e.open_time as string | null) ?? null, close: (e.close_time as string | null) ?? null, bookFrom: (e.book_from as string | null) ?? null, bookUntil: (e.book_until as string | null) ?? null })),
  };
}

// Horários da empresa como regra por dia (horário único, horários da semana e datas especiais).
export function scheduleOf(input: ReadinessInput): Schedule | null {
  const s = input.settings;
  return s ? { uniform: { days: s.days, open: s.open, close: s.close }, weekly: s.weekly ?? [], exceptions: input.exceptions ?? [] } : null;
}
