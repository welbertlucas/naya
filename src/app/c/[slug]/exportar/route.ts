import { type NextRequest } from "next/server";
import { APPOINTMENT_STATUS, CHANNEL_LABEL, CONVERSATION_STATUS } from "@/lib/channels";
import { todayISO, toCsv } from "@/lib/csv";
import { EXPORT_COLUMNS } from "@/lib/export-columns";
import { dayStart } from "@/lib/period";
import { exportGate, logExport } from "@/lib/export-access";

// Planilhas (CSV que abre no Excel): contatos, conversas, agendamentos e satisfação.
// Sempre com as regras de acesso de quem baixa (cada tipo pede a permissão da tela correspondente).
const TZ = "America/Sao_Paulo";
const dt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const d = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
const phone = (p: string | null) => (p ? `+${p}` : "");
const TYPES = { conversas: "conversas", agendamentos: "agenda", satisfacao: "nps" } as const; // contatos tem fluxo próprio (escolha de campos, escopo e auditoria): exportar/contatos
type Tipo = keyof typeof TYPES;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rel = (v: unknown) => v as any;

export async function GET(request: NextRequest, ctx: RouteContext<"/c/[slug]/exportar">) {
  const { slug } = await ctx.params;
  const q = request.nextUrl.searchParams;
  const tipo = (q.get("tipo") ?? "") as Tipo;
  if (!(tipo in TYPES)) return new Response("Tipo de planilha inválido.", { status: 400 });
  const gate = await exportGate(slug, TYPES[tipo]); // permissão da tela + "exportar_dados"
  if (gate instanceof Response) return gate;
  const supabase = gate.supabase;
  const client = { id: gate.clientId };
  const days = Math.min(730, Math.max(1, Number(q.get("dias")) || 90));
  const from = dayStart(new Date(), -(days - 1)).toISOString();
  let table: unknown[][] = [];

  if (tipo === "conversas") {
    const { data } = await supabase.from("conversations")
      .select("id, protocol, status, close_reason, closed_by_name, created_at, last_message_at, closed_at, handoff_at, contacts:contacts!conversations_contact_id_fkey(name, phone), channels:channels!conversations_channel_id_fkey(kind)")
      .eq("client_id", client.id).gte("last_message_at", from).order("last_message_at", { ascending: false }).limit(20000);
    // F57: o resumo vem pela função que exige a permissão Conversas (a coluna não é legível direto), em lotes de 500.
    const ids = (data ?? []).map((r) => r.id as string);
    const summaries = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 500) {
      const { data: rows } = await supabase.rpc("conversation_summaries", { target: client.id, ids: ids.slice(i, i + 500) });
      for (const x of (rows ?? []) as { conversation_id: string; summary: string }[]) summaries.set(x.conversation_id, x.summary);
    }
    table = [EXPORT_COLUMNS.conversas as unknown as string[],
      ...(data ?? []).map((r) => [r.protocol, rel(r.contacts)?.name ?? "Contato excluído", phone(rel(r.contacts)?.phone ?? null), CHANNEL_LABEL[rel(r.channels)?.kind] ?? "", CONVERSATION_STATUS[r.status] ?? r.status, r.handoff_at ? "Sim" : "Não", r.close_reason, r.closed_by_name, dt(r.created_at), dt(r.last_message_at), dt(r.closed_at), summaries.get(r.id as string) ?? null])];
  } else if (tipo === "agendamentos") {
    const { data } = await supabase.from("appointments")
      .select("starts_at, status, source, contacts:contacts!appointments_contact_id_fkey(name, phone), offerings:offerings!appointments_offering_id_fkey(name), professionals:professionals!appointments_professional_id_fkey(name)")
      .eq("client_id", client.id).gte("starts_at", from).order("starts_at").limit(20000);
    const SRC: Record<string, string> = { ia: "Naya (IA)", equipe: "Equipe", online: "Página online", importado: "Importado" };
    table = [EXPORT_COLUMNS.agendamentos as unknown as string[],
      ...(data ?? []).map((r) => [dt(r.starts_at), rel(r.contacts)?.name, phone(rel(r.contacts)?.phone ?? null), rel(r.offerings)?.name, rel(r.professionals)?.name, APPOINTMENT_STATUS[r.status] ?? r.status, SRC[r.source] ?? r.source])];
  } else {
    const { data } = await supabase.from("nps_responses")
      .select("score, comment, channel, created_at, replied_at, reply_text, contacts:contacts!nps_responses_contact_id_fkey(name, phone), professionals:professionals!nps_responses_professional_id_fkey(name)")
      .eq("client_id", client.id).gte("created_at", from).order("created_at", { ascending: false }).limit(20000);
    const cat = (s: number) => (s >= 9 ? "Promotor" : s >= 7 ? "Neutro" : "Detrator");
    table = [EXPORT_COLUMNS.satisfacao as unknown as string[],
      ...(data ?? []).map((r) => [dt(r.created_at), rel(r.contacts)?.name, phone(rel(r.contacts)?.phone ?? null), r.score, cat(r.score), r.comment, rel(r.professionals)?.name, CHANNEL_LABEL[r.channel ?? ""] ?? r.channel, dt(r.replied_at), r.reply_text])];
  }

  const title = { conversas: `Conversas dos últimos ${days} dias`, agendamentos: `Agendamentos a partir de ${d(from)}`, satisfacao: `Pesquisas de satisfação dos últimos ${days} dias` }[tipo];
  const fileName = `${tipo}-${slug}-${todayISO()}.csv`;
  const logged = await logExport(gate, { dataset: tipo, scope: "filtro", count: Math.max(0, table.length - 1), fields: [...EXPORT_COLUMNS[tipo]], filters: { dias: days }, fileName });
  if (!logged) return new Response("Não foi possível registrar a exportação. Tente de novo.", { status: 500 });
  return new Response(toCsv([[title], ...table]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
