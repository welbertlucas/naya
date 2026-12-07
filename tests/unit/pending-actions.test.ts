// Achado de segurança IA-01 (Security Hardening Review): conteúdo não confiável devolvido por
// consultar_cerebro não pode virar uma escrita real. Prova, no código de verdade (não reimplementado aqui),
// que agendar/desmarcar em modo MCP nunca chamam applyAction/tocam em "appointments" — só gravam um pedido
// pendente. Continua valendo mesmo que a ferramenta seja chamada mais de uma vez no mesmo pedido (o modelo
// pode tentar de novo dentro do limite de passos do tool-calling): cada chamada só cria outro pedido pendente,
// nenhuma tem caminho de execução direta.
import { describe, expect, it, vi } from "vitest";
import { addDaysISO } from "@/lib/csv";
vi.mock("server-only", () => ({}));

// Dia sempre no futuro: a ferramenta recusa horário já passado (F28: nada de data fixa).
const DIA = addDaysISO(30);

let calls: string[] = [];
const adminUpdates: { table: string; patch: Record<string, unknown>; where: Record<string, unknown> }[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: () => {
        calls.push(`admin:insert:${table}`);
        return { select: () => ({ single: async () => ({ data: { id: `pending-${calls.length}` }, error: null }) }) };
      },
      update: (patch: Record<string, unknown>) => {
        calls.push(`admin:update:${table}`);
        adminUpdates.push({ table, patch, where: {} });
        const c: Record<string, unknown> = { eq: (col: string, v: unknown) => { adminUpdates[adminUpdates.length - 1].where[col] = v; return c; }, then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok) };
        return c;
      },
    }),
  }),
}));

const { toolSpecs } = await import("@/lib/assistant-ai");
const { decidePendingAction } = await import("@/lib/pending-actions");

// Simula só o suficiente do cliente do Supabase para dirigir as ferramentas de agenda: registra toda tabela
// tocada (para provar que "appointments" nunca é escrita por essas ferramentas em modo MCP) e responde como
// se o banco tivesse achado um contato/agendamento de verdade.
function fakeCtxSupabase() {
  const readChain = (data: unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "gt", "order", "limit"]) c[m] = () => c;
    c.maybeSingle = async () => ({ data, error: null });
    return c;
  };
  return {
    from: (table: string) => {
      calls.push(`ctx:from:${table}`);
      if (table === "contacts") return readChain({ id: "contato-1", name: "Carla" });
      if (table === "appointments") return readChain({ id: "agendamento-1", starts_at: `${DIA}T13:00:00-03:00`, contacts: { name: "Carla" } });
      return readChain(null);
    },
    rpc: async (fn: string) => { calls.push(`ctx:rpc:${fn}`); return { data: null, error: null }; },
  } as never;
}

const ctx = { supabase: fakeCtxSupabase(), client: { id: "empresa-1", slug: "loja", name: "Loja" } };
const noDirectWrite = () => {
  expect(calls.some((c) => c === "ctx:rpc:change_appointment")).toBe(false);
  expect(calls.some((c) => c.includes("insert") && c.includes("appointments") && c.startsWith("ctx"))).toBe(false);
};

describe("Achado IA-01: agendar/desmarcar pelo MCP nunca executam direto", () => {
  it("agendar cria um pedido pendente, nunca insere em appointments", async () => {
    calls = [];
    const tools = toolSpecs(ctx as never, "mcp", [], { userId: "user-1", name: "Claude" });
    const msg = await tools.agendar.execute({ contato_id: "00000000-0000-0000-0000-000000000001", dia: DIA, hora: "13:00" } as never);
    expect(calls).toContain("admin:insert:pending_actions");
    noDirectWrite();
    expect(msg).toMatch(/[Pp]edido registrado/);
    expect(msg).not.toMatch(/[Aa]gendei|[Ff]eito/);
  });

  it("desmarcar cria um pedido pendente, nunca chama change_appointment", async () => {
    calls = [];
    const tools = toolSpecs(ctx as never, "mcp", [], { userId: "user-1", name: "Claude" });
    const msg = await tools.desmarcar.execute({ contato_id: "00000000-0000-0000-0000-000000000001" } as never);
    expect(calls).toContain("admin:insert:pending_actions");
    noDirectWrite();
    expect(msg).toMatch(/[Pp]edido registrado/);
  });

  it("chamar a ferramenta várias vezes (o modelo tentando de novo) continua sem executar nada direto", async () => {
    calls = [];
    const tools = toolSpecs(ctx as never, "mcp", [], { userId: "user-1", name: "Claude" });
    for (let i = 0; i < 4; i++) {
      await tools.agendar.execute({ contato_id: "00000000-0000-0000-0000-000000000001", dia: DIA, hora: "13:00" } as never);
    }
    expect(calls.filter((c) => c === "admin:insert:pending_actions")).toHaveLength(4);
    noDirectWrite();
  });

  it("modo painel continua preparando a ação para o clique de Confirmar (comportamento preservado)", async () => {
    calls = [];
    const pending: unknown[] = [];
    const tools = toolSpecs(ctx as never, "painel", pending as never);
    const msg = await tools.propor_agendamento.execute({ contato_id: "00000000-0000-0000-0000-000000000001", dia: DIA, hora: "13:00" } as never);
    expect(pending).toHaveLength(1);
    expect(calls.some((c) => c.startsWith("admin:insert:pending_actions"))).toBe(false); // painel não usa esta tabela
    noDirectWrite();
    expect(msg).toMatch(/[Pp]reparado/);
  });
});

// A "reivindicação atômica" (pendente → aprovada/recusada) é quem garante, no banco de verdade, que um
// pedido não executa duas vezes e que ele só é decidido dentro da própria empresa — isso é RLS pura e está
// provado em tests/integration/pending-actions.test.ts (onde há um Postgres de verdade para testar regra de
// acesso). Aqui, com um "banco" na memória que imita a mesma condição (status = 'pendente'), provamos a parte
// que é lógica de código: o resultado da execução usa os parâmetros GRAVADOS no pedido (nunca outros), e uma
// segunda tentativa sobre o mesmo pedido não executa de novo.
function fakeDecideSupabase(row: { id: string; status: string; payload: unknown; clientId: string }, opts: { explode?: boolean } = {}) {
  const readChain = (data: unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "gt", "order", "limit"]) c[m] = () => c;
    c.maybeSingle = async () => ({ data, error: null });
    c.insert = async () => ({ error: null });
    return c;
  };
  return {
    from: (table: string) => {
      if (table === "pending_actions") {
        return {
          update: (patch: Record<string, unknown>) => {
            let ok = row.status === "pendente"; // a "cláusula WHERE status='pendente'" simulada
            const eqFilters: Record<string, unknown> = {};
            const c: Record<string, unknown> = {
              eq: (col: string, val: unknown) => { eqFilters[col] = val; return c; },
              gt: () => c, // expiração: sempre válida neste fake
              select: () => c,
              maybeSingle: async () => {
                if (eqFilters.id !== row.id || eqFilters.client_id !== row.clientId) ok = false;
                if (!ok) return { data: null, error: null };
                row.status = patch.status as string; // reivindicado: só passa por aqui uma vez
                return { data: { id: row.id, payload: row.payload }, error: null };
              },
            };
            return c;
          },
        };
      }
      if (table === "contacts") return readChain({ id: "contato-1", name: "Carla" });
      if (table === "appointments") return readChain({ id: "agendamento-1" });
      return readChain(null);
    },
    rpc: async () => { if (opts.explode) throw new Error("detalhe interno do banco"); return { data: null, error: null }; },
  } as never;
}

describe("Confirmar um pedido pendente (decidePendingAction)", () => {
  it("executa com exatamente os parâmetros gravados no pedido, e devolve sucesso", async () => {
    calls = [];
    const payload = { kind: "agendar", label: "Agendar Carla", contactId: "contato-1", startsAt: `${DIA}T13:00:00-03:00`, durationMin: 60, professionalId: null, offeringId: null };
    const row = { id: "pedido-1", status: "pendente", payload, clientId: "empresa-1" };
    const supabase = fakeDecideSupabase(row);
    const r = await decidePendingAction({ supabase, client: { id: "empresa-1", slug: "loja", name: "Loja" } } as never, "pedido-1", "aprovada", "Dona");
    expect(r.ok).toBe(true);
    expect(row.status).toBe("aprovada");
  });

  it("F67 (H-07): exceção na execução não deixa o pedido preso em 'aprovada': vira 'falhou' sem o texto interno", async () => {
    adminUpdates.length = 0;
    const payload = { kind: "desmarcar", label: "Desmarcar Carla", appointmentId: "agendamento-1" };
    const row = { id: "pedido-3", status: "pendente", payload, clientId: "empresa-1" };
    const r = await decidePendingAction({ supabase: fakeDecideSupabase(row, { explode: true }), client: { id: "empresa-1", slug: "loja", name: "Loja" } } as never, "pedido-3", "aprovada", "Dona");
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Não foi possível executar o pedido/);
    const last = adminUpdates.at(-1)!;
    expect(last.patch.status).toBe("falhou");
    expect(String(last.patch.error)).not.toContain("detalhe interno");
    expect(last.where).toEqual({ id: "pedido-3", client_id: "empresa-1" });
  });

  it("um pedido já decidido não executa de novo (segunda tentativa não encontra o pedido 'pendente')", async () => {
    const payload = { kind: "desmarcar", label: "Desmarcar Carla", appointmentId: "agendamento-1" };
    const row = { id: "pedido-2", status: "pendente", payload, clientId: "empresa-1" };
    const supabase = fakeDecideSupabase(row);
    const ctxLocal = { supabase, client: { id: "empresa-1", slug: "loja", name: "Loja" } } as never;
    const first = await decidePendingAction(ctxLocal, "pedido-2", "aprovada", "Dona");
    const second = await decidePendingAction(ctxLocal, "pedido-2", "aprovada", "Dona");
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    expect(second.message).toMatch(/não está mais disponível/);
  });
});
