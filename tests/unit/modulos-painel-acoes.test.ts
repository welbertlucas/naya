// Ações do interruptor de módulos no Painel Naya (banco simulado, sem rede): quem pode, confirmação ao desligar, escrita e avisos.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  staff: true,
  client: { id: "c1", module_enforcement: "off" } as { id: string; module_enforcement?: string } | null,
  rows: [{ module_key: "agenda", status: "enabled" }] as { module_key: string; status: string }[],
  updateHits: [{ module_key: "agenda" }] as unknown[],
  impact: { futureAppointments: 0, queuedTasks: 0 },
  updates: [] as { table: string; patch: unknown }[],
  inserts: [] as { table: string; row: unknown }[],
  reconciles: [] as unknown[][], reconcileFails: false, reopened: 0,
}));

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error("REDIRECT:" + url); } }));
vi.mock("@/lib/data", () => ({ isStaff: async () => h.staff, getUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/module-reconcile-data", () => ({
  applyAgendaReconcile: async (...a: unknown[]) => { h.reconciles.push(a); if (h.reconcileFails) throw new Error("x"); return { reopened: h.reopened }; },
}));
vi.mock("@/lib/module-admin-data", () => ({ futureAgendaImpact: async () => h.impact }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      let kind = "select";
      let patch: unknown = null;
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        update: (p: unknown) => { kind = "update"; patch = p; return q; },
        insert: async (row: unknown) => { h.inserts.push({ table, row }); return { error: null }; },
        maybeSingle: async () => ({ data: table === "clients" ? h.client : null }),
        then: (ok: (v: unknown) => unknown) => {
          if (kind === "update") { h.updates.push({ table, patch }); return Promise.resolve({ data: h.updateHits, error: null }).then(ok); }
          return Promise.resolve({ data: h.rows, error: null }).then(ok);
        },
      };
      return q;
    },
  }),
}));

import { reconcileModule, setEnforcement, setModuleStatus, setModuleValidity } from "@/app/painel/empresa/[slug]/modulos/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const run = async (fn: () => Promise<unknown>) => {
  try { await fn(); } catch (e) { const m = (e as Error).message; if (m.startsWith("REDIRECT:")) return decodeURIComponent(m.slice(9)); throw e; }
  return null;
};

beforeEach(() => {
  h.staff = true; h.client = { id: "c1", module_enforcement: "off" };
  h.rows = [{ module_key: "agenda", status: "enabled" }]; h.updateHits = [{ module_key: "agenda" }];
  h.impact = { futureAppointments: 0, queuedTasks: 0 }; h.updates = []; h.inserts = [];
  h.reconciles = []; h.reconcileFails = false; h.reopened = 0;
});

describe("setModuleStatus", () => {
  it("quem não é da equipe Naya é mandado de volta e nada é gravado", async () => {
    h.staff = false;
    expect(await run(() => setModuleStatus("emp", "agenda", form({ acao: "desligar" })))).toMatch(/^\/painel\?aviso=Só a equipe Naya/);
    expect(h.updates).toEqual([]);
    expect(h.inserts).toEqual([]);
  });
  it("módulo desconhecido e empresa inexistente não gravam", async () => {
    expect(await run(() => setModuleStatus("emp", "inexistente", form({ acao: "desligar" })))).toContain("Módulo desconhecido");
    h.client = null;
    expect(await run(() => setModuleStatus("emp", "agenda", form({ acao: "desligar" })))).toContain("Empresa não encontrada");
    expect(h.updates).toEqual([]);
  });
  it("desligar sem nada pendente grava na hora", async () => {
    expect(await run(() => setModuleStatus("emp", "agenda", form({ acao: "desligar" })))).toContain("Agenda desligado");
    expect(h.updates).toEqual([{ table: "client_modules", patch: { status: "disabled" } }]);
  });
  it("com agendamentos futuros, pede confirmação e não grava sem ela", async () => {
    h.impact = { futureAppointments: 2, queuedTasks: 3 };
    const url = await run(() => setModuleStatus("emp", "agenda", form({ acao: "desligar" })));
    expect(url).toContain("Confirme para desligar");
    expect(url).toContain("2 agendamento(s) futuro(s)");
    expect(h.updates).toEqual([]);
  });
  it("com a confirmação, desliga (os agendamentos não são tocados: só client_modules é escrita)", async () => {
    h.impact = { futureAppointments: 2, queuedTasks: 3 };
    await run(() => setModuleStatus("emp", "agenda", form({ acao: "desligar", confirmo: "1" })));
    expect(h.updates).toEqual([{ table: "client_modules", patch: { status: "disabled" } }]);
    expect(h.inserts).toEqual([]);
  });
  it("ligar não pede confirmação e cria a linha se ela não existir", async () => {
    h.impact = { futureAppointments: 9, queuedTasks: 9 };
    h.updateHits = [];
    expect(await run(() => setModuleStatus("emp", "agenda", form({ acao: "ligar" })))).toContain("Agenda ligado");
    expect(h.updates).toEqual([{ table: "client_modules", patch: { status: "enabled" } }]);
    expect(h.inserts).toEqual([{ table: "client_modules", row: { client_id: "c1", module_key: "agenda", status: "enabled" } }]);
  });
});

describe("setModuleValidity", () => {
  it("só a equipe Naya altera", async () => {
    h.staff = false;
    expect(await run(() => setModuleValidity("emp", "agenda", form({ vence_em: "2026-12-31" })))).toMatch(/^\/painel\?aviso=/);
    expect(h.updates).toEqual([]);
  });
  it("data inválida não grava", async () => {
    expect(await run(() => setModuleValidity("emp", "agenda", form({ vence_em: "31/12/2026" })))).toContain("inválida");
    expect(h.updates).toEqual([]);
  });
  it("grava o fim do dia em Brasília e, em branco, remove o vencimento", async () => {
    expect(await run(() => setModuleValidity("emp", "agenda", form({ vence_em: "2026-12-31" })))).toContain("Vencimento salvo");
    expect(await run(() => setModuleValidity("emp", "agenda", form({ vence_em: "" })))).toContain("Vencimento removido");
    expect(h.updates.map((u) => u.patch)).toEqual([{ valid_until: "2026-12-31T23:59:59-03:00" }, { valid_until: null }]);
  });
});

describe("reconcileModule", () => {
  const rec = (f: Record<string, string> = { confirmo: "1" }) => run(() => reconcileModule("emp", "agenda", form(f)));
  it("só a equipe Naya reconcilia", async () => {
    h.staff = false;
    expect(await rec()).toMatch(/^\/painel\?aviso=/);
    expect(h.reconciles).toEqual([]);
  });
  it("sem a confirmação não reabre nada", async () => {
    expect(await rec({})).toContain("Confirme para reabrir");
    expect(h.reconciles).toEqual([]);
  });
  it("com o módulo desligado ou vencido não reconcilia", async () => {
    h.rows = [{ module_key: "agenda", status: "disabled", valid_until: null } as never];
    expect(await rec()).toContain("Ligue o módulo");
    h.rows = [{ module_key: "agenda", status: "enabled", valid_until: "2020-01-01T00:00:00Z" } as never];
    expect(await rec()).toContain("Ligue o módulo");
    expect(h.reconciles).toEqual([]);
  });
  it("com o módulo ativo e a confirmação, reabre e conta quantas voltaram", async () => {
    h.reopened = 7;
    expect(await rec()).toContain("7 tarefa(s) reaberta(s)");
    expect(h.reconciles).toEqual([["c1", "u1"]]);
    h.reopened = 0;
    expect(await rec()).toContain("Nada a reabrir");
  });
  it("erro na reabertura vira aviso, sem derrubar a página", async () => {
    h.reconcileFails = true;
    expect(await rec()).toContain("Não foi possível reconciliar");
  });
  it("módulo sem reconciliação é recusado", async () => {
    expect(await run(() => reconcileModule("emp", "inexistente", form({ confirmo: "1" })))).toContain("Módulo desconhecido");
  });
});

describe("setEnforcement", () => {
  const set = (f: Record<string, string>) => run(() => setEnforcement("emp", form(f)));
  it("só a equipe Naya troca o modo", async () => {
    h.staff = false;
    expect(await set({ modo: "shadow" })).toMatch(/^\/painel\?aviso=Só a equipe Naya/);
    expect(h.updates).toEqual([]);
  });
  it("modo desconhecido, empresa inexistente e mesmo modo não gravam", async () => {
    expect(await set({ modo: "ligado" })).toContain("Modo desconhecido");
    expect(await set({})).toContain("Modo desconhecido");
    expect(await set({ modo: "off" })).toContain("já está em");
    h.client = null;
    expect(await set({ modo: "shadow" })).toContain("Empresa não encontrada");
    expect(h.updates).toEqual([]);
  });
  it("shadow e off gravam sem confirmação, só em clients.module_enforcement", async () => {
    expect(await set({ modo: "shadow" })).toContain("Regra em Simulação (shadow)");
    h.client = { id: "c1", module_enforcement: "on" };
    expect(await set({ modo: "off" })).toContain("Regra em Desligada (off)");
    expect(h.updates).toEqual([
      { table: "clients", patch: { module_enforcement: "shadow" } },
      { table: "clients", patch: { module_enforcement: "off" } },
    ]);
  });
  it("'on' sem confirmação não grava e diz o que vai sumir", async () => {
    h.rows = [{ module_key: "agenda", status: "disabled" }];
    const url = await set({ modo: "on" });
    expect(url).toContain("Confirme para ligar a regra");
    expect(url).toContain("Agenda");
    expect(h.updates).toEqual([]);
  });
  it("'on' com confirmação grava", async () => {
    h.rows = [{ module_key: "agenda", status: "disabled" }];
    expect(await set({ modo: "on", confirmo: "1" })).toContain("Regra em Valendo (on)");
    expect(h.updates).toEqual([{ table: "clients", patch: { module_enforcement: "on" } }]);
  });
  it("se o banco não alterou nenhuma linha (sem permissão), avisa em vez de dizer que deu certo", async () => {
    h.updateHits = [];
    expect(await set({ modo: "shadow" })).toContain("Não foi possível trocar a regra");
  });
});
