import "server-only";
import { AGENDA_SECTIONS, orderSlides, pickSections, type ReportDoc, type Slide, TEMPLATES, toSlides } from "@/lib/report-builder";
import { buildReport } from "@/lib/report-builder-data";
import { reportPeriod } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";
import { isModuleOff } from "@/lib/module-access-data";

// Relatórios guardados: gerar (e registrar quem gerou), abrir, listar o histórico.
export type ReportParams = { modelo?: string; secoes?: string; periodo?: string; de?: string; ate?: string; titulo?: string };

export async function createReport(
  client: { id: string; name: string },
  params: ReportParams,
) {
  const supabase = await createClient();
  const p = reportPeriod({ periodo: params.periodo, de: params.de, ate: params.ate });
  const sections = pickSections({ secoes: params.secoes, modelo: params.modelo }, (await isModuleOff(client.id, "agenda", "report:create")) ? AGENDA_SECTIONS : []);
  const doc = await buildReport(client, p, sections, { title: params.titulo });
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const template = TEMPLATES.some((t) => t.key === params.modelo) ? params.modelo : "personalizado";
  const clean: ReportParams = { modelo: template, secoes: sections.join(","), periodo: p.key, ...(p.key === "outro" ? { de: p.de, ate: p.ate } : {}), titulo: params.titulo || undefined };
  const { data, error } = await supabase.from("reports").insert({
    client_id: client.id, title: doc.title, template, period_label: p.label, date_from: p.de, date_to: p.ate, sections,
    params: clean, doc, slides: toSlides(doc), created_by_name: (me as string | null) ?? "Equipe",
  }).select("id").single();
  if (error || !data) throw new Error(`Não foi possível guardar o relatório: ${error?.message}`);
  return { id: data.id as string, doc };
}

export type SavedReport = {
  id: string; title: string; template: string | null; period_label: string; date_from: string; date_to: string; params: ReportParams;
  doc: ReportDoc; slides: Slide[]; created_by: string | null; created_by_name: string | null; created_at: string; updated_by_name: string | null; updated_at: string | null;
};

export async function getReport(clientId: string, id: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("reports").select("*").eq("client_id", clientId).eq("id", id).maybeSingle();
  const r = data as SavedReport | null;
  return r ? { ...r, slides: orderSlides(r.slides) } : null;
}

export async function listReports(clientId: string, limit = 50) {
  const supabase = await createClient();
  const { data } = await supabase.from("reports")
    .select("id, title, template, period_label, created_by, created_by_name, created_at, updated_by_name, updated_at")
    .eq("client_id", clientId).order("created_at", { ascending: false }).limit(limit);
  return (data ?? []) as Omit<SavedReport, "doc" | "slides" | "params" | "date_from" | "date_to">[];
}

// Endereço do gerador já preenchido com o mesmo pedido (para gerar de novo com os números de hoje).
export const builderQuery = (p: ReportParams) =>
  new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "")).toString();
