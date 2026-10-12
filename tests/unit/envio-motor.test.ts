// F05b/F10 no motor das Máquinas de sistema (lembrete e confirmação, processMessage): janela de 24h do WhatsApp,
// nova tentativa só em erro temporário (teto de 3), envio incerto nunca reenviado e reclaim que não duplica.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type SendResult = { ok: true; externalId: string } | { ok: false; error: string; reason?: "window" | "transient" | "uncertain" };
// updateError: "marca" = só a gravação de send_started_at falha; "todas" = qualquer gravação em automation_runs falha (banco fora do ar).
type Cfg = { kind: "lembrete" | "confirmacao"; channelKind: string; lastInboundAt: string | null; optedOut: boolean; run: Record<string, unknown>; sendResult: SendResult | null; updateError?: "marca" | "todas" };
let cfg: Cfg;
const events: string[] = [];
const updates: { id: unknown; patch: Record<string, unknown> }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const chain = (resolve: (flags: { replied: boolean }) => unknown) => {
      const flags = { replied: false };
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "limit"]) c[m] = () => c;
      c.gt = () => { flags.replied = true; return c; }; // a conferência "cliente já respondeu" usa .gt; a da janela não
      c.maybeSingle = async () => ({ data: resolve(flags), error: null });
      return c;
    };
    return {
      from: (table: string) => {
        if (table === "automations") return chain(() => ({ kind: cfg.kind, active: true, steps: [{ text: "Oi {primeiro_nome}" }] }));
        if (table === "appointments") return chain(() => ({ id: "ag-1", starts_at: "2026-10-01T16:00:00-03:00" }));
        if (table === "contacts") return chain(() => ({ opted_out_at: cfg.optedOut ? "2026-09-01T00:00:00Z" : null }));
        if (table === "clients") return chain(() => ({ timezone: "America/Sao_Paulo" }));
        if (table === "client_settings") return chain(() => ({ quiet_start: "21:00", quiet_end: "08:00", booking_days: [0, 1, 2, 3, 4, 5, 6], booking_open: "00:00", booking_close: "23:59" }));
        if (table === "conversations") return {
          ...chain(() => ({ id: "conv-1", channels: { kind: cfg.channelKind } })),
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
        };
        if (table === "messages") return chain((f) => (f.replied ? null : cfg.lastInboundAt ? { created_at: cfg.lastInboundAt } : null));
        if (table === "automation_runs") return {
          update: (patch: Record<string, unknown>) => ({ eq: async (_k: string, id: unknown) => {
            updates.push({ id, patch });
            if (cfg.updateError === "todas" || (cfg.updateError === "marca" && patch.send_started_at)) return { data: null, error: { message: "connection reset" } };
            if (patch.send_started_at) events.push("marca");
            return { data: null, error: null };
          } }),
        };
        return chain(() => null);
      },
      rpc: async () => ({ data: [cfg.run], error: null }),
    };
  },
}));
const deliverArgs: unknown[][] = [];
vi.mock("@/lib/core", () => ({
  deliverToChannel: async (...args: unknown[]) => { events.push("envia"); deliverArgs.push(args); return cfg.sendResult; },
  whyNotDelivered: async () => "O canal não está conectado.",
}));
vi.mock("@/lib/templates", () => ({
  contactVars: async () => new Map([["contato-1", { primeiro_nome: "Carla" }]]),
  renderTemplate: (b: string, v: Record<string, string>) => b.replace(/\{([a-z_]+)\}/g, (w, k) => v[k] ?? w),
}));

const { processDueAutomations } = await import("@/lib/automations");

const NOW = new Date("2026-10-01T14:00:00-03:00");
const run = (over: Record<string, unknown> = {}) => ({ id: "run-1", client_id: "empresa-1", automation_id: "auto-1", contact_id: "contato-1", appointment_id: "ag-1", step: 0, created_at: "2026-10-01T05:00:00Z", attempts: 0, send_started_at: null, ...over });
const base = (over: Partial<Cfg> = {}): Cfg => ({ kind: "lembrete", channelKind: "whatsapp", lastInboundAt: "2026-10-01T12:00:00-03:00", optedOut: false, run: run(), sendResult: { ok: true, externalId: "x" }, ...over });
const final = () => updates.filter((u) => u.patch.status).at(-1)!.patch;
const sends = () => events.filter((e) => e === "envia").length;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); events.length = 0; updates.length = 0; deliverArgs.length = 0; });
afterEach(() => vi.useRealTimers());

describe.each(["lembrete", "confirmacao"] as const)("janela de 24h do WhatsApp (%s)", (kind) => {
  it("última mensagem do cliente há 30h: fora_da_janela, não é falha e o canal nem é chamado", async () => {
    cfg = base({ kind, lastInboundAt: "2026-09-30T08:00:00-03:00" });
    const r = await processDueAutomations();
    expect(r).toMatchObject({ failed: 0, skipped: 1, sent: 0 });
    expect(final()).toMatchObject({ status: "fora_da_janela", send_started_at: null });
    expect(String(final().reason)).toMatch(/24h/);
    expect(sends()).toBe(0);
  });
  it("cliente nunca escreveu: também fora da janela", async () => {
    cfg = base({ kind, lastInboundAt: null });
    await processDueAutomations();
    expect(final().status).toBe("fora_da_janela");
    expect(sends()).toBe(0);
  });
  it("cliente escreveu há 2h: dentro da janela, envia", async () => {
    cfg = base({ kind });
    const r = await processDueAutomations();
    expect(r.sent).toBe(1);
    expect(final().status).toBe("enviado");
  });
  it("envio feito: guarda o id do canal em provider_id; envio recusado não guarda identificador", async () => {
    cfg = base({ kind, sendResult: { ok: true, externalId: "evolution:3EB0ENVIO" } });
    await processDueAutomations();
    expect(final()).toMatchObject({ status: "enviado", provider_id: "evolution:3EB0ENVIO" });
    expect(final()).not.toHaveProperty("conversation_id");
    updates.length = 0;
    cfg = base({ kind, sendResult: { ok: false, error: "recusado" } });
    await processDueAutomations();
    expect(final().status).toBe("falhou");
    expect(updates.some((u) => "provider_id" in u.patch)).toBe(false);
  });
});

describe("canais sem janela de 24h", () => {
  it.each(["telegram", "whatsapp_gateway"])("%s com a última mensagem do cliente há 30 dias: envia normalmente", async (channelKind) => {
    cfg = base({ channelKind, lastInboundAt: "2026-09-01T08:00:00-03:00" });
    const r = await processDueAutomations();
    expect(r.sent).toBe(1);
    expect(final().status).toBe("enviado");
    expect(sends()).toBe(1);
  });
});

describe("falha de envio por motivo tipado", () => {
  it("a Meta recusou por janela (131047) mesmo com a conferência local aberta: vira fora_da_janela, sem nova tentativa", async () => {
    cfg = base({ sendResult: { ok: false, error: "131047: Re-engagement message", reason: "window" } });
    const r = await processDueAutomations();
    expect(r).toMatchObject({ failed: 0, skipped: 1 });
    expect(final()).toMatchObject({ status: "fora_da_janela", last_error: "131047: Re-engagement message" });
    expect(sends()).toBe(1);
  });

  it("erro temporário (5xx/429): volta para a fila com tentativa +1 e espera crescente", async () => {
    cfg = base({ sendResult: { ok: false, error: "503: indisponível", reason: "transient" } });
    const r = await processDueAutomations();
    expect(r).toMatchObject({ postponed: 1, failed: 0 });
    expect(final()).toMatchObject({ status: "agendado", claimed_at: null, attempts: 1, last_error: "503: indisponível", send_started_at: null });
    expect(new Date(final().due_at as string).getTime() - NOW.getTime()).toBe(5 * 60000);

    updates.length = 0; events.length = 0;
    cfg = base({ run: run({ attempts: 1 }), sendResult: { ok: false, error: "503: indisponível", reason: "transient" } });
    await processDueAutomations();
    expect(final()).toMatchObject({ status: "agendado", attempts: 2 });
    expect(new Date(final().due_at as string).getTime() - NOW.getTime()).toBe(15 * 60000);
  });

  it("3ª falha temporária: encerra como falhou (teto de 3), com o motivo", async () => {
    cfg = base({ run: run({ attempts: 2 }), sendResult: { ok: false, error: "503: indisponível", reason: "transient" } });
    const r = await processDueAutomations();
    expect(r).toMatchObject({ failed: 1, postponed: 0 });
    expect(final()).toMatchObject({ status: "falhou", attempts: 3, last_error: "503: indisponível" });
    expect(String(final().reason)).toMatch(/3 tentativas/);
  });

  it("tempo esgotado (uncertain): NÃO reenvia; fica como envio_incerto para a equipe conferir", async () => {
    cfg = base({ sendResult: { ok: false, error: "A Meta não respondeu", reason: "uncertain" } });
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(final()).toMatchObject({ status: "envio_incerto", last_error: "A Meta não respondeu", send_started_at: null });
    expect(String(final().reason)).toMatch(/confira na conversa/);
    expect(updates.some((u) => u.patch.status === "agendado")).toBe(false);
    expect(sends()).toBe(1);
  });

  it("erro definitivo: falhou na hora, sem nova tentativa", async () => {
    cfg = base({ sendResult: { ok: false, error: "100: Invalid parameter" } });
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(final()).toMatchObject({ status: "falhou", reason: "100: Invalid parameter", last_error: "100: Invalid parameter" });
    expect(updates.some((u) => u.patch.status === "agendado")).toBe(false);
  });

  it("canal sem conexão/credencial (deliverToChannel devolve null): falhou com o motivo real, sem tentar de novo", async () => {
    cfg = base({ sendResult: null });
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(final()).toMatchObject({ status: "falhou", reason: "O canal não está conectado." });
  });
});

describe("reclaim e idempotência", () => {
  it("o início do envio é marcado ANTES de chamar o canal", async () => {
    cfg = base();
    await processDueAutomations();
    expect(events).toEqual(["marca", "envia"]);
  });

  it("execução reivindicada de novo com um envio já iniciado e sem resultado: envio_incerto, NÃO reenvia", async () => {
    cfg = base({ run: run({ send_started_at: "2026-10-01T13:50:00-03:00" }) });
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(sends()).toBe(0);
    expect(final()).toMatchObject({ status: "envio_incerto" });
    expect(String(final().reason)).toMatch(/interrompido/);
  });

  it("uma nova tentativa agendada (marcador já limpo) segue o caminho normal e envia", async () => {
    cfg = base({ run: run({ attempts: 1, send_started_at: null }) });
    const r = await processDueAutomations();
    expect(r.sent).toBe(1);
  });

  it("antes de cada nova tentativa as conferências continuam valendo (descadastro)", async () => {
    cfg = base({ run: run({ attempts: 1 }), optedOut: true });
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(sends()).toBe(0);
    expect(String(final().reason)).toMatch(/sair/);
  });

  it("antes de cada nova tentativa as conferências continuam valendo (silêncio): adia, sem enviar", async () => {
    vi.setSystemTime(new Date("2026-10-01T05:00:00-03:00")); // dentro do silêncio (21h-8h), antes do agendamento das 16h
    cfg = base({ run: run({ attempts: 1 }), lastInboundAt: "2026-10-01T04:00:00-03:00" });
    const r = await processDueAutomations();
    expect(r.postponed).toBe(1);
    expect(sends()).toBe(0);
  });
});

describe("gravação de send_started_at que falha (o envio ainda NÃO começou)", () => {
  it("não chama o canal; devolve a execução à fila (agendado, claimed_at nulo, novo due_at) e registra o erro, sem contar tentativa", async () => {
    cfg = base({ updateError: "marca" });
    const r = await processDueAutomations();
    expect(sends()).toBe(0); // a) deliverToChannel não é chamado
    expect(r).toMatchObject({ postponed: 1, failed: 0, sent: 0 });
    const back = final();
    expect(back.status).toBe("agendado"); // b)
    expect(back.claimed_at).toBeNull(); // c)
    expect(back.send_started_at).toBeNull(); // sem marca sobrando: a próxima rodada envia normalmente
    expect(new Date(back.due_at as string).getTime() - NOW.getTime()).toBe(2 * 60000); // d)
    expect(String(back.last_error)).toMatch(/registrar o início do envio.*connection reset/); // e)
    expect(back).not.toHaveProperty("attempts"); // não é tentativa de envio
    expect(updates.some((u) => u.patch.status === "envio_incerto")).toBe(false); // não é incerto: nada foi enviado
  });

  it("depois de voltar à fila, a execução segue o caminho normal: com a marca gravando de novo, envia uma vez só", async () => {
    cfg = base({ updateError: "marca" });
    await processDueAutomations();
    expect(sends()).toBe(0);
    updates.length = 0; events.length = 0;
    cfg = base({ run: run({ send_started_at: null }) }); // a fila devolve a mesma execução, sem marca
    const r = await processDueAutomations();
    expect(r.sent).toBe(1);
    expect(sends()).toBe(1);
  });

  it("banco fora do ar (nem a devolução à fila grava): não envia, não lança, e a execução fica sem marca para o reclaim pegar depois", async () => {
    cfg = base({ updateError: "todas" });
    await expect(processDueAutomations()).resolves.toMatchObject({ postponed: 1, failed: 0 });
    expect(sends()).toBe(0);
    expect(updates.every((u) => u.patch.status !== "enviado" && u.patch.status !== "envio_incerto")).toBe(true);
  });
});

// F12: só a Confirmação 24h e o Lembrete 2h pedem a exceção controlada do modo teste (options.transactional). As conferências do motor continuam valendo ANTES do envio.
describe("exceção transacional do modo teste (F12)", () => {
  it.each(["lembrete", "confirmacao"] as const)("%s elegível: deliverToChannel recebe { transactional: true }", async (kind) => {
    cfg = base({ kind });
    await processDueAutomations();
    expect(sends()).toBe(1);
    expect(deliverArgs[0][4]).toEqual({ transactional: true });
    expect(deliverArgs[0][3]).toMatchObject({ author: "sistema" });
  });
  it("proteção preservada (descadastro): nem chega a pedir a exceção, nada é enviado", async () => {
    cfg = base({ optedOut: true });
    await processDueAutomations();
    expect(deliverArgs).toHaveLength(0); expect(sends()).toBe(0);
  });
  it("proteção preservada (agendamento que já começou): pulado, sem pedir a exceção", async () => {
    vi.setSystemTime(new Date("2026-10-01T17:00:00-03:00")); // o agendamento do mock começa às 16:00
    cfg = base();
    await processDueAutomations();
    expect(deliverArgs).toHaveLength(0); expect(final()).toMatchObject({ status: "pulado" });
  });
  it("proteção preservada (silêncio): adiado, sem pedir a exceção", async () => {
    vi.setSystemTime(new Date("2026-10-01T22:00:00-03:00"));
    cfg = base({ run: run({ due_at: "2026-10-01T21:00:00-03:00" }) });
    await processDueAutomations();
    expect(deliverArgs).toHaveLength(0);
  });
  it("a exceção só é pedida por este ponto do motor: o texto do processMessage é a única origem de `transactional`", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../../src/lib/automations.ts", import.meta.url), "utf8");
    expect(src.match(/transactional/g)!.length).toBeGreaterThan(0);
    expect(src).toMatch(/const transactional = automation\.kind === "confirmacao" \|\| automation\.kind === "lembrete";/);
    expect(src.match(/\{ transactional \}/g)).toHaveLength(1); // uma única chamada de sendFromRun passa a opção
  });
});

