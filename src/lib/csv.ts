// Planilhas (CSV com ponto e vírgula, abre direto no Excel em português).

// Célula segura: textos que começam com = + - @ viram texto (evita fórmula maliciosa na planilha).
export function csvCell(v: unknown) {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s) ? `'${s}` : s;
  return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export const csvMoney = (v: number | string | null | undefined) => (v === null || v === undefined ? "" : Number(v).toFixed(2).replace(".", ","));
export const toCsv = (rows: unknown[][]) => "﻿" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n");
export const todayISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
// Data (AAAA-MM-DD) de hoje em Brasília somada a n dias; ao meio-dia para a conta não depender da hora do servidor (UTC).
export const addDaysISO = (n: number, from: Date = new Date()) =>
  new Date(Date.parse(`${from.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" })}T12:00:00-03:00`) + n * 86400000).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

// Lê uma planilha (CSV) enviada pela pessoa: aceita ; ou , como separador (Excel varia por idioma/região),
// campos entre aspas (com "" para aspas dentro do texto) e ignora o BOM e linhas totalmente em branco.
export function fromCsv(text: string): string[][] {
  const body = text.replace(/^﻿/, "");
  const firstLine = body.split(/\r?\n/, 1)[0] ?? "";
  const delim = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], field = "", inQuotes = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (inQuotes) {
      if (c === '"') { if (body[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += c;
      continue;
    }
    if (c === '"') inQuotes = true;
    else if (c === delim) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && body[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

// Soma meses mantendo o dia (31/01 + 1 mês = 28 ou 29/02).
export function addMonths(iso: string, months: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}
