import { type NextRequest } from "next/server";
import { APPOINTMENT_STATUS, CHANNEL_LABEL, CONVERSATION_STATUS } from "@/lib/channels";
import { todayISO, toCsv } from "@/lib/csv";
import { dayStart } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";

// Planilhas (CSV que abre no Excel): contatos, conversas, agendamentos e satisfação.
// Sempre com as regras de acesso de quem baixa (cada tipo pede a permissão da tela correspondente).
const TZ = "America/Sao_Paulo";
const dt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const d = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
const phone = (p: string | null) => (p ? `+${p}` : "");
const SOURCE: Record<string, string> = { anuncio: "Anúncio", organico: "Orgânico", indicacao: "Indicação", site: "Site", importado: "Importado", outro: "Outro" };
const TYPES = { contatos: "clientes", conversas: "conversas", agendamentos: "agenda", satisfacao: "nps" } as const;
type Tipo = keyof typeof TYPES;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rel = (v: unknown) => v as any;

export async function GET(request: NextRequest, ctx: RouteContext<"/c/[slug]/exportar">) {
  const { slug } = await ctx.params;
  const q = request.nextUrl.searchParams;
  const tipo = (q.get("tipo") ?? "") as Tipo;
  if (!(tipo in TYPES)) return new Response("Tipo de planilha inválido.", { status: 400 });
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) return new Response("Empresa não encontrada", { status: 404 });
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: TYPES[tipo] });
  if (!allowed) return new Response("O seu perfil não tem acesso a esses dados.", { status: 403 });
  const days = Math.min(730, Math.max(1, Number(q.get("dias")) || 90));
  const from = dayStart(new Date(), -(days - 1)).toISOString();
  let table: unknown[][] = [];

  if (tipo === "contatos") {
    const { data } = await supabase.from("contact_crm").select("id, name, channel, tags, temperature, pipeline_stage, visits, last_activity, days_to_birthday, nps_score, opt_out").eq("client_id", client.id).order("name").limit(20000);
    const { data: extra } = await supabase.from("contacts").select("id, phone, email, source, birthday, city, neighborhood, created_at").eq("client_id", client.id).limit(20000);
    const byId = new Map((extra ?? []).map((c) => [c.id, c]));
    table = [["Nome", "Telefone", "E-mail", "Origem", "Canal", "Etiquetas", "Temperatura", "Etapa", "Visitas", "Última atividade", "Aniversário", "Bairro", "Cidade", "Nota NPS", "Recebe mensagens", "Chegou em"],
      ...(data ?? []).map((r) => { const c = byId.get(r.id); return [r.name, phone(c?.phone ?? null), c?.email, SOURCE[c?.source ?? ""] ?? c?.source, CHANNEL_LABEL[r.channel] ?? r.channel, (r.tags as string[]).join(", "), r.temperature, r.pipeline_stage, r.visits, dt(r.last_activity), d(c?.birthday ?? null), c?.neighborhood, c?.city, r.nps_score, r.opt_out ? "Não" : "Sim", dt(c?.created_at ?? null)]; })];
  } else if (tipo === "conversas") {
    const { data } = await supabase.from("conversations")
      .select("protocol, status, close_reason, closed_by_name, summary, created_at, last_message_at, closed_at, handoff_at, contacts:contacts!conversations_contact_id_fkey(name, phone), channels:channels!conversations_channel_id_fkey(kind)")
      .eq("client_id", client.id).gte("last_message_at", from).order("last_message_at", { ascending: false }).limit(20000);
    table = [["Protocolo", "Contato", "Telefone", "Canal", "Situação", "Passou para a equipe", "Motivo do encerramento", "Encerrada por", "Início", "Última mensagem", "Encerrada em", "Resumo"],
      ...(data ?? []).map((r) => [r.protocol, rel(r.contacts)?.name, phone(rel(r.contacts)?.phone ?? null), CHANNEL_LABEL[rel(r.channels)?.kind] ?? "", CONVERSATION_STATUS[r.status] ?? r.status, r.handoff_at ? "Sim" : "Não", r.close_reason, r.closed_by_name, dt(r.created_at), dt(r.last_message_at), dt(r.closed_at), r.summary])];
  } else if (tipo === "agendamentos") {
    const { data } = await supabase.from("appointments")
      .select("starts_at, status, source, contacts:contacts!appointments_contact_id_fkey(name, phone), offerings:offerings!appointments_offering_id_fkey(name), professionals:professionals!appointments_professional_id_fkey(name)")
      .eq("client_id", client.id).gte("starts_at", from).order("starts_at").limit(20000);
    const SRC: Record<string, string> = { ia: "Naya (IA)", equipe: "Equipe", online: "Página online", importado: "Importado" };
    table = [["Data e hora", "Contato", "Telefone", "Serviço", "Profissional", "Situação", "Marcado por"],
      ...(data ?? []).map((r) => [dt(r.starts_at), rel(r.contacts)?.name, phone(rel(r.contacts)?.phone ?? null), rel(r.offerings)?.name, rel(r.professionals)?.name, APPOINTMENT_STATUS[r.status] ?? r.status, SRC[r.source] ?? r.source])];
  } else {
    const { data } = await supabase.from("nps_responses")
      .select("score, comment, channel, created_at, replied_at, reply_text, contacts:contacts!nps_responses_contact_id_fkey(name, phone), professionals:professionals!nps_responses_professional_id_fkey(name)")
      .eq("client_id", client.id).gte("created_at", from).order("created_at", { ascending: false }).limit(20000);
    const cat = (s: number) => (s >= 9 ? "Promotor" : s >= 7 ? "Neutro" : "Detrator");
    table = [["Data", "Contato", "Telefone", "Nota", "Categoria", "Comentário", "Profissional", "Canal", "Respondido em", "Resposta da empresa"],
      ...(data ?? []).map((r) => [dt(r.created_at), rel(r.contacts)?.name, phone(rel(r.contacts)?.phone ?? null), r.score, cat(r.score), r.comment, rel(r.professionals)?.name, CHANNEL_LABEL[r.channel ?? ""] ?? r.channel, dt(r.replied_at), r.reply_text])];
  }

  const title = { contatos: "Contatos", conversas: `Conversas dos últimos ${days} dias`, agendamentos: `Agendamentos a partir de ${d(from)}`, satisfacao: `Pesquisas de satisfação dos últimos ${days} dias` }[tipo];
  return new Response(toCsv([[title], ...table]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${tipo}-${slug}-${todayISO()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
