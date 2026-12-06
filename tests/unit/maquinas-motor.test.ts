// Motor das máquinas personalizadas (processCustom), com banco simulado: cada canal é processado de forma independente,
// e tudo é reconferido na hora do envio (ligada/arquivada, gatilho, descadastro, silêncio, teto, alcance, janela de 24h).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Filters = Record<string, unknown>;
type Cfg = {
  automation: Record<string, unknown>;
  appointment: Record<string, unknown> | null;
  conversationStatus: string | null;
  optedOut: boolean;
  quiet: boolean;
  identities: string[]; // canais em que o contato tem conta
  conversations: string[]; // canais em que já existe conversa
  sentToday: number;
  lastInboundAt: string | null;
  runs: Record<string, unknown>[];
  sendResult: { ok: true; externalId: string } | { ok: false; error: string; reason?: string } | null;
  markError?: boolean; // a gravação de send_started_at falha
  repliedSince?: boolean; // 'parar quando': o contato escreveu (qualquer canal) depois do evento
  apptCreatedSince?: boolean; // 'parar quando': o contato agendou depois do evento
  stopError?: "conversas" | "mensagens" | "agendamentos"; // 'parar quando': a leitura dessa tabela falha
  noConversations?: boolean; // o contato não tem nenhuma conversa
  ensaio?: string[]; // canais (kind) cuja conversa é do WhatsApp de ensaio (settings.f44_ensaio)
};
// Filtro por um tipo (eq) ou por uma lista (in): devolve a lista de tipos pedida.
const kindsOf = (f: Filters, k: string): string[] => (f[k] !== undefined ? [String(f[k])] : ((f[`in:${k}`] as string[] | undefined) ?? []));
let cfg: Cfg;
const updates: { id: unknown; patch: Record<string, unknown> }[] = [];
const delivered: { conversationId: string; text: string }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const resolve = (table: string, f: Filters): unknown => {
      switch (table) {
        case "automations": return cfg.automation;
        case "appointments": return f.id ? cfg.appointment : (cfg.apptCreatedSince ? { id: "ag-novo" } : null); // sem id = busca do "parar quando" (agendou depois do evento)
        case "conversations": return f.id ? (cfg.conversationStatus ? { status: cfg.conversationStatus } : null)
          : (() => { // cfg.conversations em ordem de recência: a primeira de um tipo pedido é a mais recente
            const k = cfg.conversations.find((c) => kindsOf(f, "channels.kind").includes(c));
            return k ? { id: `conv-${k}`, channels: { kind: k, settings: cfg.ensaio?.includes(k) ? { f44_ensaio: true } : {} } } : null;
          })();
        case "contacts": return { opted_out_at: cfg.optedOut ? "2026-01-01T00:00:00Z" : null };
        case "clients": return { timezone: "America/Sao_Paulo" };
        case "client_settings": return { quiet_start: cfg.quiet ? "00:00" : "03:00", quiet_end: cfg.quiet ? "23:59" : "03:01" };
        case "contact_identities": return cfg.identities.some((k) => kindsOf(f, "channel_kind").includes(k)) ? { id: "ident" } : null;
        case "messages": if (f["in:conversation_id"]) return cfg.repliedSince ? { id: 1 } : null; // busca do "parar quando" (qualquer canal, nas conversas do contato)
          return cfg.lastInboundAt ? { created_at: cfg.lastInboundAt } : null;
        default: return null;
      }
    };
    const chain = (table: string, head = false) => {
      const f: Filters = {};
      const c: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit", "gt", "gte", "neq"]) c[m] = () => c;
      c.in = (k: string, v: unknown) => { f[`in:${k}`] = v; return c; };
      c.eq = (k: string, v: unknown) => { f[k] = v; return c; };
      c.maybeSingle = async () => {
        const readFails = (table === "messages" && f["in:conversation_id"] && cfg.stopError === "mensagens") || (table === "appointments" && !f.id && cfg.stopError === "agendamentos");
        return readFails ? { data: null, error: { message: "falha de leitura" } } : { data: resolve(table, f), error: null };
      };
      c.then = (ok: (v: unknown) => unknown) => ok(head ? { count: cfg.sentToday, data: null, error: null }
        : table === "conversations" ? { data: cfg.noConversations ? [] : [{ id: "conv-whatsapp" }, { id: "conv-telegram" }], error: cfg.stopError === "conversas" ? { message: "falha de leitura" } : null } // lista de conversas do contato ("parar quando")
        : { data: null, error: null });
      return c;
    };
    return {
      from: (table: string) => ({
        select: (_cols: string, opts?: { head?: boolean }) => chain(table, !!opts?.head),
        update: (patch: Record<string, unknown>) => ({ eq: async (_k: string, id: unknown) => {
          if (table === "automation_runs" || table === "conversations") updates.push({ id, patch });
          if (cfg.markError && table === "automation_runs" && patch.send_started_at) return { data: null, error: { message: "connection reset" } };
          return { data: null, error: null };
        } }),
      }),
      rpc: async () => ({ data: cfg.runs, error: null }),
    };
  },
}));
vi.mock("@/lib/core", () => ({
  deliverToChannel: async (_c: string, conversationId: string, msg: { text: string }) => {
    delivered.push({ conversationId, text: msg.text });
    return cfg.sendResult;
  },
  whyNotDelivered: async () => "O canal Telegram não está conectado.",
}));
vi.mock("@/lib/templates", () => ({
  contactVars: async () => new Map([["contato-1", { primeiro_nome: "Carla", servico: "outro", hora: "00:00" }]]),
  renderTemplate: (b: string, v: Record<string, string>) => b.replace(/\{([a-z_]+)\}/g, (w, k) => v[k] ?? w),
}));

const { processDueAutomations } = await import("@/lib/automations");

const run = (id: string, channel: string, step = 0) => ({
  id, client_id: "empresa-1", automation_id: "maq-1", contact_id: "contato-1", appointment_id: "ag-1", conversation_id: null, step,
  created_at: "2026-10-01T10:00:00Z", channel, event_key: "ag-1",
});
const base = (over: Partial<Cfg> = {}): Cfg => ({
  automation: { kind: "personalizada", active: true, archived_at: null, trigger_event: "compareceu", channels: ["whatsapp", "telegram"], survey_id: null, steps: [{ delay_minutes: 0, text: "Oi {primeiro_nome}, como foi {servico} às {hora}?" }] },
  appointment: { starts_at: "2026-10-01T10:00:00-03:00", status: "compareceu", offerings: { name: "Limpeza de pele" }, professionals: { name: "Ana" } },
  conversationStatus: null, optedOut: false, quiet: false, identities: ["whatsapp", "telegram"], conversations: ["whatsapp", "telegram"], sentToday: 0,
  lastInboundAt: "2026-10-01T14:00:00-03:00", runs: [run("r-wa", "whatsapp"), run("r-tg", "telegram")], sendResult: { ok: true, externalId: "x" }, ...over,
});
const statusOf = (id: string) => updates.filter((u) => u.id === id && u.patch.status).at(-1)?.patch;

describe("Motor: máquinas personalizadas", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T15:00:00-03:00")); updates.length = 0; delivered.length = 0; });
  afterEach(() => vi.useRealTimers());

  it("manda pelos dois canais, de forma independente, com os dados do atendimento que disparou (não o 'próximo' do cliente)", async () => {
    cfg = base();
    const r = await processDueAutomations();
    expect(r.sent).toBe(2);
    expect(delivered.map((d) => d.conversationId).sort()).toEqual(["conv-telegram", "conv-whatsapp"]);
    expect(delivered[0].text).toBe("Oi Carla, como foi Limpeza de pele às 10:00?");
    expect(statusOf("r-wa")?.status).toBe("enviado");
    expect(statusOf("r-tg")?.status).toBe("enviado");
  });

  it("auditoria: execução enviada grava provider_id e a conversa usada; execução que falha não grava nenhum dos dois", async () => {
    cfg = base({ sendResult: { ok: true, externalId: "evolution:3EB0CUSTOM" } });
    await processDueAutomations();
    expect(statusOf("r-wa")).toMatchObject({ status: "enviado", provider_id: "evolution:3EB0CUSTOM", conversation_id: "conv-whatsapp" });
    expect(statusOf("r-tg")).toMatchObject({ status: "enviado", provider_id: "evolution:3EB0CUSTOM", conversation_id: "conv-telegram" });
    updates.length = 0;
    cfg = base({ sendResult: { ok: false, error: "canal recusou" } });
    await processDueAutomations();
    expect(statusOf("r-wa")).toMatchObject({ status: "falhou" });
    expect(updates.some((u) => "provider_id" in u.patch || "conversation_id" in u.patch)).toBe(false);
  });

  it("auditoria: a conversa do gatilho, quando a execução já tem uma, não é sobrescrita", async () => {
    cfg = base({ runs: [{ ...run("r-wa", "whatsapp"), conversation_id: "conv-do-gatilho" }] });
    await processDueAutomations();
    expect(statusOf("r-wa")).toMatchObject({ status: "enviado", provider_id: "x" });
    expect(statusOf("r-wa")).not.toHaveProperty("conversation_id");
  });

  it("fora da janela de 24h num canal não impede o outro: WhatsApp vira fora_da_janela (não é falha), Telegram sai", async () => {
    cfg = base({ lastInboundAt: "2026-09-29T10:00:00-03:00" });
    const r = await processDueAutomations();
    expect(r.failed).toBe(0);
    expect(r.skipped).toBe(1);
    expect(r.sent).toBe(1);
    expect(statusOf("r-wa")).toMatchObject({ status: "fora_da_janela" });
    expect(String(statusOf("r-wa")?.reason)).toMatch(/24h/);
    expect(delivered.map((d) => d.conversationId)).toEqual(["conv-telegram"]); // a janela fechada nem chama o canal
    expect(statusOf("r-tg")?.status).toBe("enviado");
  });

  it("a Meta recusa por janela (131047) apesar da conferência local aberta: fora_da_janela, não é falha", async () => {
    cfg = base({ runs: [run("r-wa", "whatsapp")], sendResult: { ok: false, error: "131047: Re-engagement message", reason: "window" } });
    const r = await processDueAutomations();
    expect(r).toMatchObject({ failed: 0, skipped: 1 });
    expect(statusOf("r-wa")).toMatchObject({ status: "fora_da_janela", last_error: "131047: Re-engagement message" });
  });

  it("erro temporário no WhatsApp volta para a fila (tentativa +1); o Telegram do mesmo evento não é afetado", async () => {
    cfg = base({ sendResult: { ok: false, error: "503: indisponível", reason: "transient" } });
    const r = await processDueAutomations();
    expect(r).toMatchObject({ postponed: 2, failed: 0 });
    expect(statusOf("r-wa")).toMatchObject({ status: "agendado", attempts: 1 });
  });

  it("3ª falha temporária encerra como falhou; tempo esgotado vira envio_incerto e nunca volta para a fila", async () => {
    cfg = base({ runs: [{ ...run("r-wa", "whatsapp"), attempts: 2 }], sendResult: { ok: false, error: "503: x", reason: "transient" } });
    await processDueAutomations();
    expect(statusOf("r-wa")).toMatchObject({ status: "falhou", attempts: 3 });
    updates.length = 0;
    cfg = base({ runs: [run("r-wa", "whatsapp")], sendResult: { ok: false, error: "A Meta não respondeu", reason: "uncertain" } });
    await processDueAutomations();
    expect(statusOf("r-wa")).toMatchObject({ status: "envio_incerto" });
    expect(updates.some((u) => u.patch.status === "agendado")).toBe(false);
  });

  it("execução reivindicada de novo com envio já iniciado: não reenvia, fica envio_incerto", async () => {
    cfg = base({ runs: [{ ...run("r-tg", "telegram"), send_started_at: "2026-10-01T14:50:00-03:00" }] });
    await processDueAutomations();
    expect(delivered).toHaveLength(0);
    expect(statusOf("r-tg")).toMatchObject({ status: "envio_incerto" });
  });

  it("send_started_at não gravou: nada é enviado e as duas execuções voltam à fila (não vira envio_incerto)", async () => {
    cfg = base({ markError: true });
    const r = await processDueAutomations();
    expect(delivered).toHaveLength(0);
    expect(r).toMatchObject({ postponed: 2, sent: 0, failed: 0 });
    for (const id of ["r-wa", "r-tg"]) {
      expect(statusOf(id)).toMatchObject({ status: "agendado", claimed_at: null, last_error: expect.stringContaining("registrar o início do envio") });
      expect(new Date(statusOf(id)!.due_at as string).getTime() - new Date("2026-10-01T15:00:00-03:00").getTime()).toBe(2 * 60000);
    }
  });

  it("erro do provedor num canal = falhou com o motivo", async () => {
    cfg = base({ runs: [run("r-tg", "telegram")], sendResult: { ok: false, error: "bot bloqueado" } });
    await processDueAutomations();
    expect(statusOf("r-tg")).toEqual({ status: "falhou", reason: "bot bloqueado", last_error: "bot bloqueado", send_started_at: null });
  });

  it("cliente sem conta no canal = pulado (não falha); sem conversa também", async () => {
    cfg = base({ identities: ["whatsapp"], runs: [run("r-tg", "telegram")] });
    await processDueAutomations();
    expect(statusOf("r-tg")).toEqual({ status: "pulado", reason: "Cliente sem conta no Telegram." });
    cfg = base({ conversations: [], runs: [run("r-tg", "telegram")] });
    await processDueAutomations();
    expect(String(statusOf("r-tg")?.reason)).toMatch(/ainda não conversou/);
    expect(delivered).toHaveLength(0);
  });

  it("desligada, arquivada ou canal retirado da máquina: nada é enviado", async () => {
    for (const [over, motivo] of [
      [{ active: false }, /desligada/], [{ archived_at: "2026-10-01T12:00:00Z", active: false }, /arquivada/], [{ channels: ["whatsapp"] }, /retirado/],
    ] as const) {
      cfg = base({ runs: [run("r-tg", "telegram")] });
      cfg.automation = { ...cfg.automation, ...over };
      await processDueAutomations();
      expect(statusOf("r-tg")?.status).toBe("pulado");
      expect(String(statusOf("r-tg")?.reason)).toMatch(motivo);
    }
    expect(delivered).toHaveLength(0);
  });

  // Editar uma máquina ligada: o que já está na fila é reavaliado na hora do envio (nunca com a configuração antiga).
  describe("depois de editar a máquina (fila reavaliada)", () => {
    const edited = (over: Record<string, unknown>, runs = [run("r-wa", "whatsapp"), run("r-tg", "telegram")]) => {
      cfg = base({ runs });
      cfg.automation = { ...cfg.automation, ...over };
    };
    it("passo que deixou de usar o canal: pulada com o motivo; o outro canal do passo sai", async () => {
      edited({ steps: [{ delay_minutes: 0, text: "Oi {primeiro_nome}", channels: ["whatsapp"] }] });
      await processDueAutomations();
      expect(statusOf("r-tg")).toEqual({ status: "pulado", reason: "Este canal foi retirado deste passo." });
      expect(statusOf("r-wa")?.status).toBe("enviado");
    });
    it("passo apagado: pulada com o motivo", async () => {
      edited({}, [{ ...run("r-wa", "whatsapp", 1) }]);
      await processDueAutomations();
      expect(statusOf("r-wa")).toEqual({ status: "pulado", reason: "Sem texto definido para este passo." });
      expect(delivered).toHaveLength(0);
    });
    it("gatilho trocado (compareceu → faltou) enquanto o atendimento continua 'compareceu': pulada, fora de contexto", async () => {
      edited({ trigger_event: "faltou" });
      const r = await processDueAutomations();
      expect(r.skipped).toBe(2);
      expect(String(statusOf("r-wa")?.reason)).toMatch(/mudou de situação/);
    });
    it("texto editado vale para o que já está na fila; atraso editado não muda quem já foi agendado", async () => {
      edited({ steps: [{ delay_minutes: 99999, text: "Texto novo, {primeiro_nome}!" }] });
      await processDueAutomations();
      expect(delivered.map((d) => d.text)).toEqual(["Texto novo, Carla!", "Texto novo, Carla!"]);
      expect(statusOf("r-wa")?.status).toBe("enviado");
    });
  });

  it("gatilho que deixou de valer (compareceu → virou faltou) é pulado", async () => {
    cfg = base({ appointment: { starts_at: "2026-10-01T10:00:00-03:00", status: "faltou", offerings: null, professionals: null } });
    const r = await processDueAutomations();
    expect(r.skipped).toBe(2);
    expect(delivered).toHaveLength(0);
  });

  it("descadastro vale para todos os canais", async () => {
    cfg = base({ optedOut: true });
    const r = await processDueAutomations();
    expect(r.skipped).toBe(2);
    expect(String(statusOf("r-wa")?.reason)).toMatch(/optou por sair/);
  });

  it("teto de 3 mensagens por contato, por canal, por dia", async () => {
    cfg = base({ sentToday: 3 });
    const r = await processDueAutomations();
    expect(r.skipped).toBe(2);
    expect(String(statusOf("r-tg")?.reason)).toMatch(/Limite diário/);
    cfg = base({ sentToday: 2, runs: [run("r-tg", "telegram")] });
    expect((await processDueAutomations()).sent).toBe(1);
  });

  it("silêncio global adia (volta para a fila), nunca pula", async () => {
    cfg = base({ quiet: true });
    const r = await processDueAutomations();
    expect(r.postponed).toBe(2);
    expect(statusOf("r-wa")).toMatchObject({ status: "agendado", claimed_at: null });
    expect(delivered).toHaveLength(0);
  });

  it("variável sem valor para o gatilho nunca sai crua para o cliente", async () => {
    cfg = base({ runs: [run("r-tg", "telegram")] });
    cfg.automation = { ...cfg.automation, steps: [{ delay_minutes: 0, text: "Olá {primeiro_nome}, use o código {cupom}" }] };
    await processDueAutomations();
    expect(statusOf("r-tg")?.status).toBe("pulado");
    expect(delivered).toHaveLength(0);
  });

  it("conversa encerrada: só envia se a conversa continua encerrada", async () => {
    const conv = { ...run("r-tg", "telegram"), appointment_id: null, conversation_id: "c-1" };
    cfg = base({ runs: [conv], conversationStatus: "ia" });
    cfg.automation = { ...cfg.automation, trigger_event: "conversa_encerrada" };
    await processDueAutomations();
    expect(String(statusOf("r-tg")?.reason)).toMatch(/reaberta/);
    cfg = base({ runs: [conv], conversationStatus: "encerrada", appointment: null });
    cfg.automation = { ...cfg.automation, trigger_event: "conversa_encerrada", steps: [{ delay_minutes: 0, text: "Obrigada, {primeiro_nome}!" }] };
    expect((await processDueAutomations()).sent).toBe(1);
  });
});

describe("Motor: F52, máquina no WhatsApp por QR Code", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T15:00:00-03:00")); updates.length = 0; delivered.length = 0; });
  afterEach(() => vi.useRealTimers());
  const onlyWa = (over: Partial<Cfg> = {}) => base({ automation: { ...base().automation, channels: ["whatsapp"] }, runs: [run("r-wa", "whatsapp")], ...over });

  it("empresa só com o WhatsApp por QR: a máquina \"whatsapp\" envia na conversa do QR", async () => {
    cfg = onlyWa({ identities: ["whatsapp_gateway"], conversations: ["whatsapp_gateway"] });
    const r = await processDueAutomations();
    expect(r.sent).toBe(1);
    expect(delivered.map((d) => d.conversationId)).toEqual(["conv-whatsapp_gateway"]);
    expect(statusOf("r-wa")?.status).toBe("enviado");
  });
  it("no QR não existe a janela de 24h: cliente que não escreve há dias ainda recebe", async () => {
    cfg = onlyWa({ identities: ["whatsapp_gateway"], conversations: ["whatsapp_gateway"], lastInboundAt: "2026-09-20T10:00:00-03:00" });
    const r = await processDueAutomations();
    expect(r.sent).toBe(1);
    expect(statusOf("r-wa")?.status).toBe("enviado");
  });
  it("no oficial a janela continua valendo, e a mensagem NUNCA é desviada para o QR (mesmo com conversa no QR)", async () => {
    cfg = onlyWa({ identities: ["whatsapp", "whatsapp_gateway"], conversations: ["whatsapp", "whatsapp_gateway"], lastInboundAt: "2026-09-29T10:00:00-03:00" });
    const r = await processDueAutomations();
    expect(r.sent).toBe(0);
    expect(statusOf("r-wa")).toMatchObject({ status: "fora_da_janela" });
    expect(delivered).toHaveLength(0);
  });
  it("com os dois conectados, vale a conversa mais recente do cliente", async () => {
    cfg = onlyWa({ identities: ["whatsapp", "whatsapp_gateway"], conversations: ["whatsapp_gateway", "whatsapp"], lastInboundAt: "2026-09-29T10:00:00-03:00" });
    await processDueAutomations();
    expect(delivered.map((d) => d.conversationId)).toEqual(["conv-whatsapp_gateway"]);
  });
  it("conversa do WhatsApp de ensaio nunca recebe mensagem de máquina", async () => {
    cfg = onlyWa({ identities: ["whatsapp_gateway"], conversations: ["whatsapp_gateway"], ensaio: ["whatsapp_gateway"] });
    await processDueAutomations();
    expect(statusOf("r-wa")).toMatchObject({ status: "pulado", reason: expect.stringMatching(/ensaio/) });
    expect(delivered).toHaveLength(0);
  });
  it("cliente sem conta em nenhum WhatsApp: pulado como antes", async () => {
    cfg = onlyWa({ identities: [], conversations: [] });
    await processDueAutomations();
    expect(statusOf("r-wa")).toEqual({ status: "pulado", reason: "Cliente sem conta no WhatsApp." });
  });
});

describe("Motor: 'parar quando' (stop_when)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T15:00:00-03:00")); updates.length = 0; delivered.length = 0; });
  afterEach(() => vi.useRealTimers());

  it("respondeu: o contato escreveu depois do evento (em qualquer canal) e cancela os pendentes de TODOS os canais, sem enviar nada", async () => {
    cfg = base({ repliedSince: true });
    cfg.automation = { ...cfg.automation, stop_when: ["respondeu"] };
    const r = await processDueAutomations();
    expect(r).toMatchObject({ skipped: 2, sent: 0, failed: 0 });
    expect(delivered).toHaveLength(0);
    expect(statusOf("r-wa")).toMatchObject({ status: "pulado" });
    expect(statusOf("r-tg")).toMatchObject({ status: "pulado" });
    expect(String(statusOf("r-wa")?.reason)).toMatch(/respondeu/);
  });

  it("respondeu configurado, mas o contato não respondeu: envia normalmente", async () => {
    cfg = base({ repliedSince: false });
    cfg.automation = { ...cfg.automation, stop_when: ["respondeu"] };
    expect((await processDueAutomations()).sent).toBe(2);
  });

  it("sem stop_when, resposta do contato não interrompe (comportamento de antes)", async () => {
    cfg = base({ repliedSince: true });
    expect((await processDueAutomations()).sent).toBe(2);
    cfg = base({ repliedSince: true });
    cfg.automation = { ...cfg.automation, stop_when: [] };
    expect((await processDueAutomations()).sent).toBe(2);
  });

  it("agendamento_mudou em gatilho SEM agendamento (conversa encerrada): agendou depois do evento = pulado", async () => {
    const conv = { ...run("r-wa", "whatsapp"), appointment_id: null, conversation_id: "c-1" };
    cfg = base({ runs: [conv], conversationStatus: "encerrada", appointment: null, apptCreatedSince: true });
    cfg.automation = { ...cfg.automation, trigger_event: "conversa_encerrada", stop_when: ["agendamento_mudou"], steps: [{ delay_minutes: 0, text: "Obrigada, {primeiro_nome}!" }] };
    expect((await processDueAutomations()).skipped).toBe(1);
    expect(String(statusOf("r-wa")?.reason)).toMatch(/agendou/);
    expect(delivered).toHaveLength(0);
    cfg = base({ runs: [conv], conversationStatus: "encerrada", appointment: null, apptCreatedSince: false });
    cfg.automation = { ...cfg.automation, trigger_event: "conversa_encerrada", stop_when: ["agendamento_mudou"], steps: [{ delay_minutes: 0, text: "Obrigada, {primeiro_nome}!" }] };
    expect((await processDueAutomations()).sent).toBe(1);
  });

  it("agendamento_mudou em gatilho de agendamento não duplica a regra: só vale o cancelamento que já existia (triggerStillHolds)", async () => {
    cfg = base({ apptCreatedSince: true });
    cfg.automation = { ...cfg.automation, stop_when: ["agendamento_mudou"] };
    expect((await processDueAutomations()).sent).toBe(2); // agendamento continua 'compareceu': segue
    cfg = base({ appointment: { starts_at: "2026-10-01T10:00:00-03:00", status: "faltou", offerings: null, professionals: null } });
    cfg.automation = { ...cfg.automation, stop_when: ["agendamento_mudou"] };
    await processDueAutomations();
    expect(String(statusOf("r-wa")?.reason)).toMatch(/mudou de situação/);
  });

  it("conversas em canais diferentes: a resposta em qualquer uma conta (a busca cobre todas as conversas do contato)", async () => {
    cfg = base({ repliedSince: true });
    cfg.automation = { ...cfg.automation, stop_when: ["respondeu"], channels: ["whatsapp"], steps: [{ delay_minutes: 0, text: "Oi", channels: ["whatsapp"] }] };
    cfg.runs = [run("r-wa", "whatsapp")];
    expect((await processDueAutomations()).skipped).toBe(1); // a resposta pode ter vindo do Telegram: o canal da execução é só WhatsApp
  });

  it("contato sem nenhuma conversa: ninguém respondeu, segue", async () => {
    cfg = base({ noConversations: true, repliedSince: true }); // repliedSince não é nem consultado sem conversas
    cfg.automation = { ...cfg.automation, stop_when: ["respondeu"] };
    expect((await processDueAutomations()).sent).toBe(2);
  });

  describe("falha de leitura nunca autoriza o envio", () => {
    for (const [stopError, stop, trigger] of [["conversas", "respondeu", "compareceu"], ["mensagens", "respondeu", "compareceu"], ["agendamentos", "agendamento_mudou", "conversa_encerrada"]] as const) {
      it(`erro na leitura de ${stopError}: nada é enviado e a execução volta para a fila (tentativa +1, com o erro registrado)`, async () => {
        const conv = { ...run("r-wa", "whatsapp"), appointment_id: null, conversation_id: "c-1" };
        cfg = trigger === "conversa_encerrada" ? base({ runs: [conv], conversationStatus: "encerrada", appointment: null, stopError }) : base({ stopError });
        cfg.automation = { ...cfg.automation, trigger_event: trigger, stop_when: [stop], steps: [{ delay_minutes: 0, text: "Oi {primeiro_nome}!" }] };
        const r = await processDueAutomations();
        expect(delivered).toHaveLength(0);
        expect(r).toMatchObject({ sent: 0, skipped: 0 });
        expect(r.postponed).toBeGreaterThanOrEqual(1);
        expect(statusOf("r-wa")).toMatchObject({ status: "agendado", attempts: 1 });
        expect(String(statusOf("r-wa")?.last_error)).toMatch(new RegExp(stopError));
      });
    }
    it("na 3ª tentativa sem conseguir ler: falha com motivo rastreável, sem enviar", async () => {
      cfg = base({ stopError: "mensagens", runs: [{ ...run("r-wa", "whatsapp"), attempts: 2 }] });
      cfg.automation = { ...cfg.automation, stop_when: ["respondeu"] };
      const r = await processDueAutomations();
      expect(r).toMatchObject({ failed: 1, sent: 0 });
      expect(delivered).toHaveLength(0);
      expect(statusOf("r-wa")).toMatchObject({ status: "falhou", attempts: 3 });
      expect(String(statusOf("r-wa")?.reason)).toMatch(/não foi enviada/);
    });
    it("sem stop_when configurado, nenhuma dessas leituras é feita (o erro simulado não afeta o envio)", async () => {
      cfg = base({ stopError: "mensagens" });
      expect((await processDueAutomations()).sent).toBe(2);
    });
  });

  it("as demais reconferências continuam valendo com stop_when (descadastro)", async () => {
    cfg = base({ optedOut: true });
    cfg.automation = { ...cfg.automation, stop_when: ["respondeu", "agendamento_mudou"] };
    expect((await processDueAutomations()).sent).toBe(0);
    expect(String(statusOf("r-wa")?.reason)).toMatch(/optou por sair/);
  });
});

describe("Motor: gatilho aniversario", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T15:00:00-03:00")); updates.length = 0; delivered.length = 0; });
  afterEach(() => vi.useRealTimers());
  const birthdayRun = (id: string, channel: string) => ({ ...run(id, channel), appointment_id: null, conversation_id: null, event_key: "aniversario:2026" });

  it("envia só com as informações do contato, sem agendamento nem conversa de origem", async () => {
    cfg = base({ appointment: null, runs: [birthdayRun("r-wa", "whatsapp")] });
    cfg.automation = { ...cfg.automation, trigger_event: "aniversario", steps: [{ delay_minutes: 0, text: "Feliz aniversário, {primeiro_nome}!" }] };
    expect((await processDueAutomations()).sent).toBe(1);
    expect(delivered[0].text).toBe("Feliz aniversário, Carla!");
  });
  it("mensagem com {data} (que não existe sem agendamento; salva por outro caminho) nunca sai crua: pulada com motivo", async () => {
    cfg = base({ appointment: null, runs: [birthdayRun("r-wa", "whatsapp")] });
    cfg.automation = { ...cfg.automation, trigger_event: "aniversario", steps: [{ delay_minutes: 0, text: "Oi, {primeiro_nome}! Dia {data}" }] };
    const r = await processDueAutomations();
    expect(r).toMatchObject({ sent: 0, skipped: 1 });
    expect(String(statusOf("r-wa")?.reason)).toMatch(/não existe para este gatilho/);
    expect(delivered).toHaveLength(0);
  });
  it("as proteções de sempre valem: descadastro e teto diário", async () => {
    cfg = base({ appointment: null, optedOut: true, runs: [birthdayRun("r-wa", "whatsapp")] });
    cfg.automation = { ...cfg.automation, trigger_event: "aniversario", steps: [{ delay_minutes: 0, text: "Feliz aniversário!" }] };
    await processDueAutomations();
    expect(String(statusOf("r-wa")?.reason)).toMatch(/optou por sair/);
    cfg = base({ appointment: null, sentToday: 3, runs: [birthdayRun("r-wa", "whatsapp")] });
    cfg.automation = { ...cfg.automation, trigger_event: "aniversario", steps: [{ delay_minutes: 0, text: "Feliz aniversário!" }] };
    updates.length = 0;
    await processDueAutomations();
    expect(String(statusOf("r-wa")?.reason)).toMatch(/Limite diário/);
  });
  it("parar quando 'respondeu': o contato escreveu depois da criação da execução, pula", async () => {
    cfg = base({ appointment: null, repliedSince: true, runs: [birthdayRun("r-wa", "whatsapp")] });
    cfg.automation = { ...cfg.automation, trigger_event: "aniversario", stop_when: ["respondeu"], steps: [{ delay_minutes: 0, text: "Feliz aniversário!" }] };
    expect((await processDueAutomations()).skipped).toBe(1);
    expect(delivered).toHaveLength(0);
  });
});
