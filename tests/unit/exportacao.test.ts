// Exportação: catálogo de campos (CPF e aniversário desmarcados), montagem só com o escolhido, arquivo seguro, e travas por leitura do código:
// toda rota que entrega planilha passa pelo porteiro (permissão exportar_dados) e grava auditoria; nenhum dado de Questionários entra.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTACT_EXPORT, buildTable, defaultFields, groupsOf, renderExport, safeFileName, validFields } from "@/lib/export-engine";
import { ALL_PERMS, PERMISSIONS, PERM_GROUPS, PROFILE_PRESETS } from "@/lib/profiles";

describe("catálogo de campos de contatos", () => {
  it("CPF e aniversário vêm desmarcados e marcados como dado pessoal; nome, telefone e e-mail vêm marcados", () => {
    const on = defaultFields(CONTACT_EXPORT);
    expect(on).toEqual(expect.arrayContaining(["name", "phone", "email"]));
    expect(on).not.toContain("cpf");
    expect(on).not.toContain("birthday");
    expect(CONTACT_EXPORT.fields.filter((f) => f.sensitive).map((f) => f.key).sort()).toEqual(["birthday", "cpf"]);
  });
  it("campos agrupados e sem repetição", () => {
    const keys = CONTACT_EXPORT.fields.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(groupsOf(CONTACT_EXPORT).map((g) => g.group)).toEqual(["Identificação", "Cadastro", "Relacionamento"]);
  });
  it("só chaves do catálogo, na ordem do catálogo; um campo inventado é ignorado", () => {
    expect(validFields(CONTACT_EXPORT, ["email", "name", "senha", "__proto__"]).map((f) => f.key)).toEqual(["name", "email"]);
    expect(validFields(CONTACT_EXPORT, "name")).toEqual([]);
  });
  it("nenhum campo de Questionários em exportações normais", () => {
    expect(JSON.stringify(CONTACT_EXPORT)).not.toMatch(/question|resposta|anamnese|saude/i);
  });
});

describe("arquivo", () => {
  const fields = validFields(CONTACT_EXPORT, ["name", "email"]);
  const table = buildTable(fields, [{ name: "Maria; \"M\"", email: "=cmd|x", phone: "999" }]);
  it("só as colunas escolhidas", () => expect(table).toEqual([["Nome", "E-mail"], ["Maria; \"M\"", "=cmd|x"]]));
  it("CSV Excel: BOM, ponto e vírgula, aspas escapadas e fórmula neutralizada", () => {
    const out = renderExport(table, "csv_excel");
    expect(out.body.startsWith("﻿Nome;E-mail")).toBe(true);
    expect(out.body).toContain('"Maria; ""M"""');
    expect(out.body).toContain("'=cmd|x");
  });
  it("CSV padrão: vírgula e sem BOM", () => {
    const out = renderExport([["a", "b,c"], ["1", "2"]], "csv");
    expect(out.body).toBe('a,"b,c"\r\n1,2');
  });
  it("nome do arquivo seguro, sempre .csv", () => {
    expect(safeFileName("../../Contatos de Março.xlsx", "x")).toBe("Contatos-de-Marco.csv");
    expect(safeFileName("", "padrao")).toBe("padrao.csv");
    expect(safeFileName('a"b\r\nc', "x")).toBe("abc.csv");
  });
});

describe("permissão exportar_dados", () => {
  it("existe no catálogo, está no grupo Gestão e NÃO vem no perfil Gerente (nem em nenhum perfil sugerido)", () => {
    expect(ALL_PERMS).toContain("exportar_dados");
    expect(PERMISSIONS.some((p) => p.key === "exportar_dados")).toBe(true);
    expect(PERM_GROUPS.some((g) => g.keys.includes("exportar_dados"))).toBe(true);
    for (const p of PROFILE_PRESETS) expect(p.perms, p.name).not.toContain("exportar_dados");
  });
});

const SRC = join(process.cwd(), "src");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : []; });
}
const all = files(SRC).map((p) => ({ path: relative(SRC, p).replaceAll("\\", "/"), text: readFileSync(p, "utf8") }));

describe("toda rota que entrega planilha passa pelo porteiro e grava auditoria", () => {
  const routes = all.filter((f) => /\/route\.ts$/.test(f.path) && /text\/csv|renderExport\(|toCsv\(/.test(f.text));
  const IMPORT_TEMPLATE = /^app\/c\/\[slug\]\/contatos\/modelo\/route\.ts$/; // modelo vazio de importação: não tem dado de ninguém
  it("há rotas de exportação para conferir", () => expect(routes.length).toBeGreaterThanOrEqual(4));
  it("cada uma chama exportGate e logExport", () => {
    const bad = routes.filter((f) => !IMPORT_TEMPLATE.test(f.path) && !(/exportGate\(/.test(f.text) && /logExport\(/.test(f.text))).map((f) => f.path);
    expect(bad).toEqual([]);
  });
  it("o porteiro exige a permissão exportar_dados e recusa entregar sem a auditoria gravada", () => {
    const gate = all.find((f) => f.path === "lib/export-access.ts")!.text;
    expect(gate).toMatch(/perm: "exportar_dados"/);
    expect(gate).toMatch(/export_log/);
    for (const f of routes.filter((r) => !IMPORT_TEMPLATE.test(r.path))) expect(f.text, f.path).toMatch(/if \(!logged\)/);
  });
  it("nenhum arquivo de exportação mexe em tabelas de Questionários", () => {
    const bad = [...routes, ...all.filter((f) => /^lib\/export-/.test(f.path))].filter((f) => /questionnaire_/.test(f.text)).map((f) => f.path);
    expect(bad).toEqual([]);
  });
});
