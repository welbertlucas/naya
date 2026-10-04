import { csvCell, todayISO } from "@/lib/csv";

// MOTOR DE EXPORTAÇÃO — o mesmo para Contatos e (no futuro) Relatórios: um catálogo de campos por conjunto de dados (agrupados, com os
// sensíveis desmarcados por padrão), a montagem da tabela só com o que a pessoa escolheu e a geração do arquivo.
// Dados de Questionários nunca entram em exportações normais (não há campo deles em nenhum catálogo; um teste trava isso).
export type ExportField = { key: string; label: string; group: string; sensitive?: boolean; defaultOn: boolean; hint?: string };
export type ExportDataset = { key: string; title: string; fields: ExportField[] };
export type ExportFormat = "csv_excel" | "csv";
export const EXPORT_FORMATS: { key: ExportFormat; label: string; hint: string }[] = [
  { key: "csv_excel", label: "CSV para Excel (recomendado)", hint: "Abre direto no Excel em português e no Google Planilhas." },
  { key: "csv", label: "CSV padrão (vírgula)", hint: "Para outros sistemas." },
];
// A partir daqui a tela avisa que é muita gente de uma vez (dado pessoal saindo do sistema).
export const EXPORT_LARGE = 1000;
export const EXPORT_MAX = 50000;

export const CONTACT_EXPORT: ExportDataset = {
  key: "contatos", title: "Contatos",
  fields: [
    { key: "name", label: "Nome", group: "Identificação", defaultOn: true },
    { key: "phone", label: "Telefone", group: "Identificação", defaultOn: true },
    { key: "email", label: "E-mail", group: "Identificação", defaultOn: true },
    { key: "cpf", label: "CPF", group: "Identificação", defaultOn: false, sensitive: true, hint: "Dado pessoal sensível: marque só se precisar." },
    { key: "birthday", label: "Aniversário", group: "Identificação", defaultOn: false, sensitive: true, hint: "Dado pessoal: marque só se precisar." },
    { key: "source", label: "Origem", group: "Cadastro", defaultOn: true },
    { key: "channel", label: "Canal", group: "Cadastro", defaultOn: true },
    { key: "tags", label: "Etiquetas", group: "Cadastro", defaultOn: true },
    { key: "city", label: "Cidade", group: "Cadastro", defaultOn: false },
    { key: "neighborhood", label: "Bairro", group: "Cadastro", defaultOn: false },
    { key: "created_at", label: "Chegou em", group: "Cadastro", defaultOn: true },
    { key: "temperature", label: "Temperatura", group: "Relacionamento", defaultOn: false },
    { key: "pipeline_stage", label: "Etapa", group: "Relacionamento", defaultOn: false },
    { key: "visits", label: "Visitas", group: "Relacionamento", defaultOn: false },
    { key: "last_activity", label: "Última atividade", group: "Relacionamento", defaultOn: false },
    { key: "nps_score", label: "Nota de satisfação", group: "Relacionamento", defaultOn: false },
    { key: "opt_in", label: "Recebe mensagens", group: "Relacionamento", defaultOn: false },
  ],
};
export const DATASETS: Record<string, ExportDataset> = { contatos: CONTACT_EXPORT };

export const groupsOf = (d: ExportDataset) => [...new Set(d.fields.map((f) => f.group))].map((g) => ({ group: g, fields: d.fields.filter((f) => f.group === g) }));
export const defaultFields = (d: ExportDataset) => d.fields.filter((f) => f.defaultOn).map((f) => f.key);
// Só chaves que existem no catálogo, na ordem do catálogo (nunca um campo inventado pelo navegador).
export const validFields = (d: ExportDataset, wanted: unknown) => {
  const set = new Set(Array.isArray(wanted) ? wanted.map(String) : []);
  return d.fields.filter((f) => set.has(f.key));
};

export function buildTable(fields: ExportField[], rows: Record<string, unknown>[]): string[][] {
  return [fields.map((f) => f.label), ...rows.map((r) => fields.map((f) => (r[f.key] === null || r[f.key] === undefined ? "" : String(r[f.key]))))];
}

export function renderExport(table: string[][], format: ExportFormat) {
  const sep = format === "csv" ? "," : ";";
  const cell = (v: string) => { const c = csvCell(v); return sep === "," && c.includes(",") && !c.startsWith('"') ? `"${c}"` : c; };
  const body = (format === "csv_excel" ? "﻿" : "") + table.map((r) => r.map(cell).join(sep)).join("\r\n");
  return { body, mime: "text/csv; charset=utf-8", ext: "csv" };
}

// Nome do arquivo escolhido pela pessoa, seguro para baixar (sem pasta, sem caracteres estranhos, sempre .csv).
export function safeFileName(name: unknown, fallback: string, ext = "csv") {
  const base = String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\.(csv|xlsx?|txt)$/i, "").replace(/[^a-zA-Z0-9 _-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60);
  return `${base || fallback}.${ext}`;
}
export const defaultFileName = (dataset: string, slug: string) => `${dataset}-${slug}-${todayISO()}`;

export type ExportScope = "selecionados" | "filtro" | "todos";
export const SCOPE_LABEL: Record<ExportScope, string> = { selecionados: "Contatos selecionados", filtro: "Contatos do filtro atual", todos: "Todos os contatos" };
