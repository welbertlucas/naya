// Núcleo do piloto (03/12/2026): com a tela de Máquinas fora, o encerramento por inatividade e o cadastro do e-mail se ajustam em
// Configurações › Conversas. As ações gravam só na linha da própria empresa (o id nunca vem do formulário) e dizem a verdade quando o banco grava 0 linhas.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); } }));

type Write = { table: string; patch: Record<string, unknown>; filters: [string, unknown][] };
const h = vi.hoisted(() => ({ writes: [] as Write[], perms: ["configuracoes"] as string[], saved: [{ id: "x" }] as unknown[], steps: [{ text: "antigo", extra: 1 }] as unknown, automation: true }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      let patch: Record<string, unknown> | null = null;
      const q: Record<string, unknown> = {
        select: () => q, order: () => q, limit: () => q,
        eq: (col: string, v: unknown) => { filters.push([col, v]); return q; },
        update: (p: Record<string, unknown>) => { patch = p; return q; },
        maybeSingle: async () => ({ data: table === "clients" ? { id: "empresa-a", slug: "a" } : table === "automations" && h.automation ? { id: "auto-enc", steps: h.steps } : null }),
        then: (ok: (v: unknown) => unknown) => {
          if (patch) h.writes.push({ table, patch, filters });
          return Promise.resolve({ data: h.saved, error: null }).then(ok);
        },
      };
      return q;
    },
    rpc: async () => ({ data: h.perms }),
  }),
}));

import { saveEmailRequestModeConversas, saveEncerramentoText, toggleEncerramento } from "@/app/c/[slug]/configuracoes/actions";

const run = async (action: (f: FormData) => Promise<void>, fields: Record<string, string>) => {
  const f = new FormData();
  f.set("slug", "a");
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  try { await action(f); } catch (e) { const m = (e as Error).message; if (m.startsWith("REDIRECT:")) return decodeURIComponent(m.slice(9)); throw e; }
  return "";
};

beforeEach(() => { h.writes = []; h.perms = ["configuracoes"]; h.saved = [{ id: "x" }]; h.steps = [{ text: "antigo", extra: 1 }]; h.automation = true; });

describe("encerramento por inatividade em Configurações › Conversas", () => {
  it("ligar grava active=true só na linha kind='encerramento' da empresa da sessão, mesmo com um id no formulário", async () => {
    const to = await run(toggleEncerramento, { active: "true", id: "outra-maquina", client_id: "empresa-b" });
    expect(h.writes).toEqual([{ table: "automations", patch: { active: true }, filters: [["client_id", "empresa-a"], ["kind", "encerramento"]] }]);
    expect(to).toContain("/c/a/configuracoes/conversas?aviso=Encerramento automático ligado");
  });
  it("desligar grava active=false", async () => {
    const to = await run(toggleEncerramento, { active: "false" });
    expect(h.writes[0].patch).toEqual({ active: false });
    expect(to).toContain("desligado");
  });
  it("o banco grava 0 linhas (perfil sem a permissão de Máquinas): a tela não diz que ligou", async () => {
    h.saved = [];
    const to = await run(toggleEncerramento, { active: "true" });
    expect(to).toContain("não tem permissão");
  });
  it("sem a permissão de Configurações nada é gravado", async () => {
    h.perms = ["conversas"];
    const to = await run(toggleEncerramento, { active: "true" });
    expect(h.writes).toEqual([]);
    expect(to).toContain("não tem permissão para mudar as configurações");
  });
  it("salvar o aviso troca só o texto do passo, mantendo o resto", async () => {
    const to = await run(saveEncerramentoText, { text: "  Vou encerrar por aqui. Qualquer coisa, me chame!  " });
    expect(h.writes).toEqual([{ table: "automations", patch: { steps: [{ text: "Vou encerrar por aqui. Qualquer coisa, me chame!", extra: 1 }] }, filters: [["id", "auto-enc"], ["client_id", "empresa-a"]] }]);
    expect(to).toContain("Mensagem do aviso salva.");
  });
  it("aviso vazio ou longo demais não grava", async () => {
    expect(await run(saveEncerramentoText, { text: "   " })).toContain("Escreva a mensagem do aviso.");
    expect(await run(saveEncerramentoText, { text: "a".repeat(2001) })).toContain("até 2000 caracteres");
    expect(h.writes).toEqual([]);
  });
});

describe("cadastro do e-mail em Configurações › Conversas", () => {
  it("cada opção grava as duas chaves de sempre; 'Não pedir' só desliga", async () => {
    await run(saveEmailRequestModeConversas, { mode: "inicio" });
    await run(saveEmailRequestModeConversas, { mode: "depois" });
    await run(saveEmailRequestModeConversas, { mode: "off" });
    expect(h.writes.map((w) => w.patch)).toEqual([
      { lead_email_enabled: true, lead_email_required: false },
      { lead_email_enabled: true, lead_email_required: true },
      { lead_email_enabled: false },
    ]);
    expect(h.writes.every((w) => w.table === "client_settings" && w.filters[0][1] === "empresa-a")).toBe(true);
  });
  it("opção desconhecida não grava", async () => {
    expect(await run(saveEmailRequestModeConversas, { mode: "sempre" })).toContain("Escolha quando pedir o e-mail.");
    expect(h.writes).toEqual([]);
  });
});
