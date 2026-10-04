import { type NextRequest } from "next/server";
import { CHANNEL_LABEL } from "@/lib/channels";
import { applyContactFilter, parseContactFilter, resolveSelectionIds, type ContactSelection } from "@/lib/contact-filter";
import { CONTACT_EXPORT, EXPORT_MAX, buildTable, defaultFileName, renderExport, safeFileName, validFields, type ExportFormat, type ExportScope } from "@/lib/export-engine";
import { exportGate, logExport } from "@/lib/export-access";

// Exportar contatos: escopo (selecionados, filtro atual, todos), campos escolhidos, período de chegada, nome e formato do arquivo.
// POST de um formulário da tela (o navegador baixa o arquivo). Exige "clientes" + "exportar_dados" e grava a auditoria antes de entregar.
const TZ = "America/Sao_Paulo";
const dt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const d = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
const SOURCE: Record<string, string> = { anuncio: "Anúncio", organico: "Orgânico", indicacao: "Indicação", site: "Site", importado: "Importado", outro: "Outro" };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const bad = (msg: string, status = 400) => new Response(msg, { status });

type Payload = { scope?: ExportScope; selection?: ContactSelection; fields?: string[]; format?: ExportFormat; fileName?: string; from?: string; to?: string; filter?: Record<string, string> };

export async function POST(request: NextRequest, ctx: RouteContext<"/c/[slug]/exportar/contatos">) {
  const { slug } = await ctx.params;
  const gate = await exportGate(slug, "clientes");
  if (gate instanceof Response) return gate;
  let p: Payload;
  try { p = JSON.parse(String((await request.formData()).get("payload") ?? "{}")) as Payload; } catch { return bad("Pedido de exportação inválido."); }
  const scope = (["selecionados", "filtro", "todos"] as const).find((s) => s === p.scope);
  if (!scope) return bad("Escolha o que exportar.");
  const fields = validFields(CONTACT_EXPORT, p.fields);
  if (!fields.length) return bad("Escolha ao menos um dado para a planilha.");
  const format: ExportFormat = p.format === "csv" ? "csv" : "csv_excel";
  const from = p.from && DAY.test(p.from) ? p.from : null, to = p.to && DAY.test(p.to) ? p.to : null;

  // 1) quais contatos (sempre dentro da empresa de quem pede, e contato mesclado/arquivado nunca sai)
  const db = gate.supabase; // regras de acesso de quem baixa
  let ids: string[];
  if (scope === "selecionados") {
    if (!p.selection) return bad("Nenhum contato selecionado.");
    ids = await resolveSelectionIds(db, gate.clientId, p.selection, EXPORT_MAX + 1);
  } else {
    ids = [];
    const filter = scope === "filtro" ? parseContactFilter(p.filter ?? {}) : {};
    for (let off = 0; off <= EXPORT_MAX; off += 1000) {
      let q = applyContactFilter(db.from("contacts").select("id").eq("client_id", gate.clientId), filter);
      if (from) q = q.gte("created_at", `${from}T00:00:00-03:00`);
      if (to) q = q.lte("created_at", `${to}T23:59:59.999-03:00`);
      const { data } = await q.order("id").range(off, off + 999);
      ids.push(...((data as { id: string }[] | null) ?? []).map((r) => r.id));
      if (!data || data.length < 1000) break;
    }
  }
  if (scope === "selecionados" && (from || to)) {
    // período também vale para a seleção: filtra os selecionados pela data de chegada
    const keep: string[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      let q = db.from("contacts").select("id").eq("client_id", gate.clientId).in("id", ids.slice(i, i + 200));
      if (from) q = q.gte("created_at", `${from}T00:00:00-03:00`);
      if (to) q = q.lte("created_at", `${to}T23:59:59.999-03:00`);
      keep.push(...(((await q).data as { id: string }[] | null) ?? []).map((r) => r.id));
    }
    ids = keep;
  }
  if (ids.length === 0) return bad("Nenhum contato encontrado com essas escolhas.", 404);
  if (ids.length > EXPORT_MAX) return bad(`São mais de ${EXPORT_MAX.toLocaleString("pt-BR")} contatos. Use um filtro ou um período para dividir a exportação.`, 413);

  // 2) os dados (só as colunas escolhidas importam, mas buscamos em blocos e montamos tudo no servidor)
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const [{ data: base }, { data: crm }] = await Promise.all([
      db.from("contacts").select("id, name, phone, email, cpf, birthday, source, city, neighborhood, created_at").eq("client_id", gate.clientId).in("id", chunk),
      db.from("contact_crm").select("id, channel, tags, temperature, pipeline_stage, visits, last_activity, nps_score, opt_out").eq("client_id", gate.clientId).in("id", chunk),
    ]);
    const crmById = new Map((crm ?? []).map((r) => [r.id, r]));
    for (const c of base ?? []) {
      const r = crmById.get(c.id);
      rows.push({
        name: c.name, phone: c.phone ? `+${c.phone}` : "", email: c.email, cpf: c.cpf, birthday: d(c.birthday), source: SOURCE[c.source ?? ""] ?? c.source,
        channel: r ? (CHANNEL_LABEL[r.channel] ?? r.channel) : "", tags: ((r?.tags as string[] | undefined) ?? []).join(", "), city: c.city, neighborhood: c.neighborhood,
        created_at: dt(c.created_at), temperature: r?.temperature, pipeline_stage: r?.pipeline_stage, visits: r?.visits, last_activity: dt(r?.last_activity ?? null),
        nps_score: r?.nps_score, opt_in: r ? (r.opt_out ? "Não" : "Sim") : "",
      });
    }
  }
  rows.sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""), "pt-BR"));

  // 3) auditoria primeiro: sem registro, sem arquivo
  const fileName = safeFileName(p.fileName, defaultFileName("contatos", slug));
  const logged = await logExport(gate, {
    dataset: "contatos", scope, count: rows.length, fields: fields.map((f) => f.label), fileName,
    filters: { ...(scope === "filtro" ? parseContactFilter(p.filter ?? {}) : {}), ...(from ? { de: from } : {}), ...(to ? { ate: to } : {}), formato: format, ...(scope === "selecionados" ? { selecionados: rows.length } : {}) },
  });
  if (!logged) return bad("Não foi possível registrar a exportação. Tente de novo.", 500);

  const out = renderExport(buildTable(fields, rows), format);
  return new Response(out.body, { headers: { "Content-Type": out.mime, "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" } });
}
