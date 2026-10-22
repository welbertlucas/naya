// Gerador de relatórios e apresentações: seções que podem entrar, modelos prontos e o documento montado
// (o mesmo documento vira a página para PDF, a apresentação na tela e o arquivo PowerPoint).

export const SECTIONS = [
  { key: "resumo", title: "Resumo executivo", text: "Os números principais, a comparação e os destaques." },
  { key: "atendimento", title: "Atendimento e IA", text: "Conversas por canal, quanto a IA resolveu sozinha e as transferências." },
  { key: "evolucao", title: "Evolução", text: "Conversas, contatos novos, agendamentos e comparecimentos por dia ou mês." },
  { key: "agenda", title: "Agenda", text: "Comparecimento, faltas e cancelamentos por profissional." },
  { key: "servicos", title: "Serviços", text: "Os serviços mais procurados e as faltas de cada um." },
  { key: "clientes", title: "Contatos", text: "Novos, quem voltou, quem sumiu e quem mais veio." },
  { key: "nps", title: "Satisfação (NPS)", text: "Nota, mês a mês, por profissional e avaliações no Google." },
  { key: "cerebro", title: "Cérebro da IA", text: "Quanto a IA conhece a empresa e o que ela ainda não soube responder." },
  { key: "sugestoes", title: "Sugestões do Cérebro da IA", text: "Atendimento, agenda, satisfação e oportunidades." },
] as const;
export type SectionKey = (typeof SECTIONS)[number]["key"];
// Descrições das seções que citam a Agenda, para quando o módulo está desligado.
export const SECTION_TEXT_SEM_AGENDA: Partial<Record<SectionKey, string>> = {
  evolucao: "Conversas e contatos novos por dia ou mês.",
  sugestoes: "Atendimento, satisfação e oportunidades.",
};
// Seções que só fazem sentido com o módulo Agenda; com ele desligado ficam de fora do gerador e do documento.
export const AGENDA_SECTIONS: readonly SectionKey[] = ["agenda"];

export const TEMPLATES = [
  { key: "dono", title: "Reunião com o dono", text: "Visão do negócio para decidir o próximo mês.", sections: ["resumo", "atendimento", "evolucao", "agenda", "clientes", "nps", "sugestoes"] },
  { key: "atendimento", title: "Atendimento e IA", text: "Como a Naya e a equipe atenderam.", sections: ["resumo", "atendimento", "agenda", "nps", "cerebro", "sugestoes"] },
  { key: "marketing", title: "Marketing e canais", text: "O que os canais trouxeram.", sections: ["resumo", "atendimento", "clientes", "sugestoes"] },
  { key: "completo", title: "Completo", text: "Todas as seções.", sections: SECTIONS.map((s) => s.key) },
] as const satisfies readonly { key: string; title: string; text: string; sections: readonly SectionKey[] }[];
export type TemplateKey = (typeof TEMPLATES)[number]["key"];

// Seções pedidas no endereço (?secoes=resumo,vendas); sem nada, as do modelo (padrão: reunião com o dono).
export function pickSections(sp: Record<string, string | string[] | undefined>, hide: readonly SectionKey[] = []): SectionKey[] {
  const raw = [sp.secoes].flat().filter(Boolean).join(",").split(",");
  const chosen = SECTIONS.map((s) => s.key).filter((k) => raw.includes(k) && !hide.includes(k));
  if (chosen.length) return chosen;
  const t = TEMPLATES.find((x) => x.key === sp.modelo) ?? TEMPLATES[0];
  return t.sections.filter((k) => !hide.includes(k));
}

export type Kpi = { label: string; value: string; delta: number | null; lowerIsBetter?: boolean; hint?: string };
export type Chart =
  | { type: "column"; title: string; labels: string[]; series: { label: string; values: number[]; color: string }[]; money?: boolean }
  | { type: "pie"; title: string; items: { label: string; value: number }[]; money?: boolean }
  | { type: "bars"; title: string; items: { label: string; value: number }[]; money?: boolean }
  | { type: "funnel"; title: string; items: { label: string; value: number }[] };
export type Block = {
  key: SectionKey;
  title: string;
  kpis: Kpi[];
  charts: Chart[];
  table?: { title: string; head: string[]; rows: string[][] };
  insights: string[];
  // Sugestões agrupadas (ex.: campanhas, preços, concorrentes).
  groups?: TipGroup[];
  source?: string;
};
export type TipGroup = { title: string; items: string[] };
export type ReportDoc = {
  title: string;
  client: string;
  unit: string | null;
  period: string;
  compare: string;
  generatedAt: string;
  blocks: Block[];
};

export const REPORT_COLORS = ["#6B46E5", "#B9A4FF", "#1D7A45", "#D98E1F", "#B42323", "#7C3AED", "#0E7490", "#94A3B8"];
export const formatMoney = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
export const formatNumber = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
export const formatDelta = (d: number) => `${d > 0 ? "▲" : d < 0 ? "▼" : "="} ${Math.abs(Math.round(d * 100))}%`;

// Slides da apresentação (na tela, no PDF dos slides e no PowerPoint). Cada slide guarda o próprio conteúdo,
// então pode ser editado no sistema sem mexer no relatório original.
type SlideBase = { id: string; hidden?: boolean };
export type Slide = SlideBase & (
  | { kind: "cover"; eyebrow: string; title: string; subtitle: string; note: string }
  | { kind: "text"; title: string; body: string }
  // "charts" aqui: até 2 gráficos da própria seção, juntos com os números (menos slides, mesmo conteúdo).
  | { kind: "kpis"; title: string; kpis: Kpi[]; insights: string[]; charts?: Chart[] }
  | { kind: "charts"; title: string; charts: Chart[] }
  | { kind: "table"; title: string; subtitle: string; head: string[]; rows: string[][] }
  | { kind: "next"; title: string; subtitle: string; items: string[] }
  | { kind: "tips"; title: string; subtitle: string; groups: TipGroup[] }
);
export type SlideKind = Slide["kind"];
// No sistema só a capa e os próximos passos podem ser editados (o resto são os números do relatório).
export const EDITABLE: SlideKind[] = ["cover", "next"];

// Junta a edição com os slides guardados: só os campos da capa e dos próximos passos mudam.
export function mergeEditable(stored: Slide[], edited: Slide[]): Slide[] {
  const byId = new Map(edited.map((s) => [s.id, s]));
  return stored.map((s) => {
    const e = byId.get(s.id);
    if (!e || e.kind !== s.kind) return s;
    if (s.kind === "cover" && e.kind === "cover") return { ...s, eyebrow: e.eyebrow, title: e.title, subtitle: e.subtitle, note: e.note };
    if (s.kind === "next" && e.kind === "next") return { ...s, title: e.title, subtitle: e.subtitle, items: e.items };
    return s;
  });
}

let seq = 0;
export const slideId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function toSlides(doc: ReportDoc): Slide[] {
  const out: Slide[] = [{ id: slideId(), kind: "cover", eyebrow: `${doc.client}${doc.unit ? ` · ${doc.unit}` : ""}`, title: doc.title, subtitle: doc.period, note: `Comparado com ${doc.compare}` }];
  for (const b of doc.blocks) {
    // Os 2 primeiros gráficos entram junto com os números, no mesmo slide (menos slides sem tirar conteúdo);
    // o que sobrar (raro) segue como slide de gráficos à parte.
    const inlineCharts = b.charts.slice(0, 2);
    const overflowCharts = b.charts.slice(2);
    if (b.kpis.length || b.insights.length || inlineCharts.length) {
      out.push({ id: slideId(), kind: "kpis", title: b.title, kpis: b.kpis.slice(0, 8), insights: b.insights, charts: inlineCharts.length ? inlineCharts : undefined });
    }
    for (let i = 0; i < overflowCharts.length; i += 2) out.push({ id: slideId(), kind: "charts", title: b.title, charts: overflowCharts.slice(i, i + 2) });
    if (b.table?.rows.length) out.push({ id: slideId(), kind: "table", title: b.title, subtitle: b.table.title, head: b.table.head, rows: b.table.rows.slice(0, 10) });
    // Sugestões: um slide só (o último da apresentação), com até 6 grupos.
    const groups = (b.groups ?? []).filter((g) => g.items.length).slice(0, 6);
    if (groups.length) out.push({ id: slideId(), kind: "tips", title: b.title, subtitle: b.source ?? "", groups });
  }
  out.push({ id: slideId(), kind: "next", title: "Próximos passos", subtitle: "O que vamos fazer no próximo período", items: ["", "", ""] });
  return orderSlides(out);
}

// As sugestões do Cérebro fecham a apresentação: sempre os últimos slides (também nos relatórios já guardados).
export const orderSlides = (slides: Slide[]) => [...slides.filter((s) => s.kind !== "tips"), ...slides.filter((s) => s.kind === "tips")];

// Rodapé dos slides (cliente e período), igual em todos.
export const slideFooter = (doc: Pick<ReportDoc, "client" | "period">) => `${doc.client} · ${doc.period}`;

// Confere os slides que chegam do editor (formato, tamanho dos textos, quantidade) antes de salvar.
const txt = (v: unknown, max = 400) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(String(v ?? "").replace(/\./g, "").replace(",", ".")) || 0);
const list = <T,>(v: unknown, max: number, f: (x: unknown) => T | null) => (Array.isArray(v) ? v.slice(0, max).map(f).filter((x): x is T => x !== null) : []);
const rec = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

function cleanChart(v: unknown): Chart | null {
  const c = rec(v);
  const title = txt(c.title, 120);
  const items = () => list(c.items, 30, (x) => ({ label: txt(rec(x).label, 80), value: num(rec(x).value) }));
  if (c.type === "column") {
    const labels = list(c.labels, 60, (x) => txt(x, 40));
    return { type: "column", title, labels, money: c.money === true, series: list(c.series, 4, (x) => {
      const s = rec(x);
      return { label: txt(s.label, 60), color: /^#[0-9a-fA-F]{6}$/.test(String(s.color)) ? String(s.color) : "#6B46E5", values: labels.map((_, i) => num(Array.isArray(s.values) ? s.values[i] : 0)) };
    }) };
  }
  if (c.type === "pie" || c.type === "bars") return { type: c.type, title, items: items(), money: c.money === true };
  if (c.type === "funnel") return { type: "funnel", title, items: items() };
  return null;
}

export function cleanSlides(input: unknown): Slide[] | null {
  if (!Array.isArray(input) || input.length > 60) return null;
  const out: Slide[] = [];
  for (const raw of input) {
    const s = rec(raw);
    const base = { id: txt(s.id, 40) || slideId(), hidden: s.hidden === true };
    const title = txt(s.title, 160);
    if (s.kind === "cover") out.push({ ...base, kind: "cover", eyebrow: txt(s.eyebrow, 160), title, subtitle: txt(s.subtitle, 200), note: txt(s.note, 200) });
    else if (s.kind === "text") out.push({ ...base, kind: "text", title, body: txt(s.body, 4000) });
    else if (s.kind === "kpis") {
      const charts = list(s.charts, 2, cleanChart);
      out.push({ ...base, kind: "kpis", title, insights: list(s.insights, 10, (x) => txt(x, 400)), charts: charts.length ? charts : undefined, kpis: list(s.kpis, 8, (x) => {
        const k = rec(x);
        return { label: txt(k.label, 80), value: txt(k.value, 40), hint: txt(k.hint, 80) || undefined, lowerIsBetter: k.lowerIsBetter === true, delta: typeof k.delta === "number" && Number.isFinite(k.delta) ? k.delta : null };
      }) });
    }
    else if (s.kind === "charts") out.push({ ...base, kind: "charts", title, charts: list(s.charts, 2, cleanChart) });
    else if (s.kind === "table") {
      const head = list(s.head, 10, (x) => txt(x, 60));
      out.push({ ...base, kind: "table", title, subtitle: txt(s.subtitle, 160), head, rows: list(s.rows, 20, (r) => head.map((_, i) => txt(Array.isArray(r) ? r[i] : "", 80))) });
    } else if (s.kind === "next") out.push({ ...base, kind: "next", title, subtitle: txt(s.subtitle, 160), items: list(s.items, 8, (x) => txt(x, 200)) });
    else if (s.kind === "tips") out.push({ ...base, kind: "tips", title, subtitle: txt(s.subtitle, 160), groups: list(s.groups, 6, (g) => ({ title: txt(rec(g).title, 80), items: list(rec(g).items, 6, (x) => txt(x, 300)) })) });
    else return null;
  }
  return out;
}
