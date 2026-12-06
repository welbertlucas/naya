// Controle "Mostrar digitando/gravando antes de responder" (Configurações → Canais): mesclagem do JSON, ação de servidor (permissão, empresa, falhas, valor realmente gravado),
// fluxo de estado da tela e o que a tela mostra em cada canal. Banco simulado em memória; nenhuma rede.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  channels: [] as Row[],
  user: "u-a" as string | null,
  members: {} as Record<string, string[]>, // usuário -> empresas
  perms: {} as Record<string, string[]>, // `${usuário}:${empresa}` -> permissões
  writeError: false,
  dropWrite: false, // o update "não pega" (nada muda no banco)
  updates: [] as { id: unknown; client_id: unknown; settings: unknown }[],
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user ? { id: h.user } : null } }) },
    // RLS simulada: o usuário só enxerga canais das empresas de que é membro.
    from: () => ({ select: () => ({ eq: (_c: string, id: string) => ({ maybeSingle: async () => ({ data: h.channels.find((c) => c.id === id && h.members[h.user ?? ""]?.includes(c.client_id as string)) ?? null }) }) }) }),
    rpc: async (_fn: string, a: { target: string }) => ({ data: h.perms[`${h.user}:${a.target}`] ?? [] }),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const f: { id?: unknown; client_id?: unknown; patch?: Row } = {};
      const q: Record<string, unknown> = {
        select: () => q,
        update: (patch: Row) => { f.patch = patch; return q; },
        eq: (c: string, v: unknown) => { (f as Row)[c] = v; return q; },
        maybeSingle: async () => ({ data: h.channels.find((c) => c.id === f.id && c.client_id === f.client_id) ?? null }),
        then: (ok: (v: unknown) => unknown) => {
          if (f.patch) {
            if (h.writeError) return Promise.resolve({ error: { message: "falha" } }).then(ok);
            h.updates.push({ id: f.id, client_id: f.client_id, settings: f.patch.settings });
            const row = h.channels.find((c) => c.id === f.id && c.client_id === f.client_id);
            if (row && !h.dropWrite) Object.assign(row, f.patch);
          }
          return Promise.resolve({ error: null }).then(ok);
        },
      };
      return q;
    },
  }),
}));

import { GatewayChannelCard } from "@/components/gateway-channel-card";
import { AI_REPLY_TEXT, GatewayPresenceView } from "@/components/gateway-presence-toggle";
import { createPresenceFlow, type PresenceView } from "@/lib/gateway/presence-flow";
import { setGatewayAiReply, setGatewayPresence } from "@/lib/gateway/presence-setting";
import { aiReplyEnabled, mergeAiReply } from "@/lib/gateway/ai-reply";
import { mergePresence, presenceEnabled } from "@/lib/presence";

const CH_A = "11111111-1111-4111-8111-111111111111";
const CH_B = "22222222-2222-4222-8222-222222222222";
const CH_OFFICIAL = "33333333-3333-4333-8333-333333333333";
const CH_ENSAIO = "44444444-4444-4444-8444-444444444444";
const settingsOf = (id: string) => h.channels.find((c) => c.id === id)!.settings as Record<string, unknown>;

beforeEach(() => {
  h.user = "u-a"; h.writeError = false; h.dropWrite = false; h.updates.length = 0;
  h.members = { "u-a": ["emp-a"], "u-b": ["emp-b"] };
  h.perms = { "u-a:emp-a": ["configuracoes"], "u-b:emp-b": ["*"] };
  h.channels = [
    { id: CH_A, client_id: "emp-a", kind: "whatsapp_gateway", settings: { ai_reply: true, outra: { x: 1 } } },
    { id: CH_B, client_id: "emp-b", kind: "whatsapp_gateway", settings: { ai_reply: true } },
    { id: CH_OFFICIAL, client_id: "emp-a", kind: "whatsapp", settings: { waba_id: "1" } },
    { id: CH_ENSAIO, client_id: "emp-a", kind: "whatsapp_gateway", settings: { f44_ensaio: true } },
  ];
});

describe("mergePresence / presenceEnabled", () => {
  it("liga gravando só presence: 'typing' e preserva todas as outras chaves", () => {
    expect(mergePresence({ ai_reply: true, f44_instance: "x", outra: { a: 1 } }, true)).toEqual({ ai_reply: true, f44_instance: "x", outra: { a: 1 }, presence: "typing" });
  });
  it("desliga removendo SÓ a chave presence", () => {
    expect(mergePresence({ ai_reply: true, presence: "typing", outra: 2 }, false)).toEqual({ ai_reply: true, outra: 2 });
  });
  it("não altera o objeto original", () => {
    const original = { ai_reply: true, presence: "typing" };
    mergePresence(original, false);
    expect(original).toEqual({ ai_reply: true, presence: "typing" });
  });
  it("settings ausente, nulo ou inválido: parte de {} (nunca falha)", () => {
    for (const s of [null, undefined, "x", 3, [], [{ presence: "typing" }]]) {
      expect(mergePresence(s, true)).toEqual({ presence: "typing" });
      expect(mergePresence(s, false)).toEqual({});
    }
  });
  it("ligado só com 'typing'; ausente, vazio ou inválido = desligado", () => {
    expect(presenceEnabled({ presence: "typing" })).toBe(true);
    for (const s of [null, undefined, {}, { presence: "" }, { presence: "off" }, { presence: true }, { presence: "TYPING" }, { presence: "recording" }, { presence: ["typing"] }, "typing", []]) expect(presenceEnabled(s)).toBe(false);
  });
});

describe("ação de servidor: setGatewayPresence", () => {
  it("ativar grava presence: 'typing' e preserva ai_reply e as demais chaves", async () => {
    expect(await setGatewayPresence(CH_A, true)).toEqual({ ok: true, enabled: true });
    expect(settingsOf(CH_A)).toEqual({ ai_reply: true, outra: { x: 1 }, presence: "typing" });
    expect(h.updates).toEqual([{ id: CH_A, client_id: "emp-a", settings: { ai_reply: true, outra: { x: 1 }, presence: "typing" } }]);
  });
  it("desativar remove só presence", async () => {
    (settingsOf(CH_A)).presence = "typing";
    expect(await setGatewayPresence(CH_A, false)).toEqual({ ok: true, enabled: false });
    expect(settingsOf(CH_A)).toEqual({ ai_reply: true, outra: { x: 1 } });
  });
  it("já está no valor pedido: ok sem gravar nada (sem atualização duplicada)", async () => {
    expect(await setGatewayPresence(CH_A, false)).toEqual({ ok: true, enabled: false });
    expect(h.updates).toHaveLength(0);
    await setGatewayPresence(CH_A, true);
    await setGatewayPresence(CH_A, true);
    expect(h.updates).toHaveLength(1);
  });
  it("valor inválido no banco conta como desligado e ligar o corrige", async () => {
    settingsOf(CH_A).presence = "recording";
    expect(await setGatewayPresence(CH_A, true)).toEqual({ ok: true, enabled: true });
    expect(settingsOf(CH_A).presence).toBe("typing");
  });
  it("falha ao gravar: erro (sem sucesso falso) e o valor real continua desligado", async () => {
    h.writeError = true;
    const r = await setGatewayPresence(CH_A, true);
    expect(r).toEqual({ ok: false, error: "Não foi possível salvar. Tente de novo.", enabled: false });
    expect(settingsOf(CH_A)).toEqual({ ai_reply: true, outra: { x: 1 } });
  });
  it("gravação que não pegou (banco não mudou): não confirma, devolve o valor real", async () => {
    h.dropWrite = true;
    expect(await setGatewayPresence(CH_A, true)).toEqual({ ok: false, error: "A alteração não foi confirmada. Tente de novo.", enabled: false });
  });
  it("uma empresa não altera o canal de outra (a sessão não enxerga o canal): nada é gravado", async () => {
    h.user = "u-b"; // membro só da empresa B
    expect(await setGatewayPresence(CH_A, true)).toEqual({ ok: false, error: "Canal não encontrado." });
    expect(h.updates).toHaveLength(0);
    expect(settingsOf(CH_A)).toEqual({ ai_reply: true, outra: { x: 1 } });
    expect(await setGatewayPresence(CH_B, true)).toEqual({ ok: true, enabled: true }); // o próprio canal funciona
  });
  it("sem permissão de configurações: recusa e não grava", async () => {
    h.perms["u-a:emp-a"] = ["conversas"];
    const r = await setGatewayPresence(CH_A, true);
    expect(r).toMatchObject({ ok: false, error: "Você não tem permissão para mudar as configurações." });
    expect(h.updates).toHaveLength(0);
  });
  it("sem login, id inválido, canal oficial e canal de ensaio: recusa", async () => {
    h.user = null;
    expect(await setGatewayPresence(CH_A, true)).toMatchObject({ ok: false });
    h.user = "u-a";
    for (const id of ["nao-e-uuid", "", CH_OFFICIAL, CH_ENSAIO, "55555555-5555-4555-8555-555555555555"]) expect(await setGatewayPresence(id, true)).toMatchObject({ ok: false, error: expect.stringMatching(/Canal não encontrado/) });
    expect(h.updates).toHaveLength(0);
  });
  it("dois pedidos ao mesmo tempo no mesmo canal: um grava, o outro é avisado (sem gravar por cima)", async () => {
    const [a, b] = await Promise.all([setGatewayPresence(CH_A, true), setGatewayPresence(CH_A, true)]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(h.updates).toHaveLength(1);
  });
});

// F55 (a): "A Naya responde neste WhatsApp" (settings.ai_reply), com as mesmas regras do "digitando".
describe("mergeAiReply / aiReplyEnabled", () => {
  it("liga gravando só ai_reply: true e preserva as outras chaves; desliga removendo só ai_reply", () => {
    expect(mergeAiReply({ presence: "typing", outra: 1 }, true)).toEqual({ presence: "typing", outra: 1, ai_reply: true });
    expect(mergeAiReply({ presence: "typing", ai_reply: true }, false)).toEqual({ presence: "typing" });
    for (const s of [null, undefined, "x", []]) expect(mergeAiReply(s, true)).toEqual({ ai_reply: true });
  });
  it("ligado só com true (nunca com texto, número ou objeto)", () => {
    expect(aiReplyEnabled({ ai_reply: true })).toBe(true);
    for (const s of [null, {}, { ai_reply: "true" }, { ai_reply: 1 }, { ai_reply: false }, [], "ai_reply"]) expect(aiReplyEnabled(s)).toBe(false);
  });
});

describe("ação de servidor: setGatewayAiReply", () => {
  it("desligar remove só ai_reply e preserva presence e as demais chaves; ligar volta", async () => {
    settingsOf(CH_A).presence = "typing";
    expect(await setGatewayAiReply(CH_A, false)).toEqual({ ok: true, enabled: false });
    expect(settingsOf(CH_A)).toEqual({ outra: { x: 1 }, presence: "typing" });
    expect(await setGatewayAiReply(CH_A, true)).toEqual({ ok: true, enabled: true });
    expect(settingsOf(CH_A)).toEqual({ outra: { x: 1 }, presence: "typing", ai_reply: true });
  });
  it("uma empresa não altera o canal de outra; sem permissão de configurações não grava", async () => {
    h.user = "u-b";
    expect(await setGatewayAiReply(CH_A, false)).toEqual({ ok: false, error: "Canal não encontrado." });
    h.user = "u-a"; h.perms["u-a:emp-a"] = ["conversas"];
    expect(await setGatewayAiReply(CH_A, false)).toMatchObject({ ok: false, error: "Você não tem permissão para mudar as configurações.", enabled: true });
    expect(h.updates).toHaveLength(0);
  });
  it("canal oficial, de ensaio ou id inválido: recusa", async () => {
    for (const id of ["nao-e-uuid", CH_OFFICIAL, CH_ENSAIO]) expect(await setGatewayAiReply(id, true)).toMatchObject({ ok: false, error: "Canal não encontrado." });
    expect(h.updates).toHaveLength(0);
  });
  it("falha ao gravar ou gravação que não pegou: sem sucesso falso", async () => {
    h.writeError = true;
    expect(await setGatewayAiReply(CH_A, false)).toEqual({ ok: false, error: "Não foi possível salvar. Tente de novo.", enabled: true });
    h.writeError = false; h.dropWrite = true;
    expect(await setGatewayAiReply(CH_A, false)).toEqual({ ok: false, error: "A alteração não foi confirmada. Tente de novo.", enabled: true });
  });
  it("as duas opções do mesmo canal ao mesmo tempo: uma grava, a outra é avisada (sem uma apagar a outra)", async () => {
    const [a, b] = await Promise.all([setGatewayAiReply(CH_A, false), setGatewayPresence(CH_A, true)]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(h.updates).toHaveLength(1);
  });
});

describe("fluxo de estado da tela (createPresenceFlow)", () => {
  const make = (enabled: boolean, save: (f: FormData) => Promise<Parameters<typeof createPresenceFlow>[0]["save"] extends (f: FormData) => Promise<infer R> ? R : never>) => {
    const views: PresenceView[] = [];
    const done = vi.fn();
    const flow = createPresenceFlow({ channelId: CH_A, enabled, save, onChange: (v) => views.push(v), onDone: done });
    return { flow, views, done };
  };
  it("estado inicial = valor do banco", () => {
    expect(make(false, async () => ({ ok: true, enabled: false })).flow.view()).toEqual({ enabled: false, saving: false, error: null });
    expect(make(true, async () => ({ ok: true, enabled: true })).flow.view().enabled).toBe(true);
  });
  it("sucesso: trava enquanto salva, pede o valor oposto ao atual e adota o valor confirmado", async () => {
    const save = vi.fn(async (f: FormData) => ({ ok: true as const, enabled: f.get("enabled") === "true" }));
    const { flow, views, done } = make(false, save);
    await flow.toggle();
    expect(views[0]).toEqual({ enabled: false, saving: true, error: null }); // ainda não muda: espera o servidor
    expect(flow.view()).toEqual({ enabled: true, saving: false, error: null });
    const form = save.mock.calls[0][0];
    expect(form.get("channel_id")).toBe(CH_A);
    expect(form.get("enabled")).toBe("true");
    expect(done).toHaveBeenCalledTimes(1);
  });
  it("falha: mostra o erro e fica no valor do banco (sem sucesso falso)", async () => {
    const { flow, done } = make(false, async () => ({ ok: false, error: "Não foi possível salvar. Tente de novo.", enabled: false }));
    await flow.toggle();
    expect(flow.view()).toEqual({ enabled: false, saving: false, error: "Não foi possível salvar. Tente de novo." });
    expect(done).toHaveBeenCalledTimes(1);
  });
  it("falha informando outro valor real: a tela adota o valor do banco", async () => {
    const { flow } = make(false, async () => ({ ok: false, error: "A alteração não foi confirmada. Tente de novo.", enabled: true }));
    await flow.toggle();
    expect(flow.view()).toEqual({ enabled: true, saving: false, error: "A alteração não foi confirmada. Tente de novo." });
  });
  it("exceção da ação: erro genérico, valor anterior mantido, controle liberado", async () => {
    const { flow } = make(true, async () => { throw new Error("rede"); });
    await flow.toggle();
    expect(flow.view()).toEqual({ enabled: true, saving: false, error: "Não foi possível salvar. Tente de novo." });
  });
  it("clique duplo: um pedido só", async () => {
    let release!: () => void;
    const save = vi.fn(() => new Promise<{ ok: true; enabled: boolean }>((r) => { release = () => r({ ok: true, enabled: true }); }));
    const { flow } = make(false, save);
    const first = flow.toggle();
    await flow.toggle();
    expect(save).toHaveBeenCalledTimes(1);
    release(); await first;
    expect(flow.view().enabled).toBe(true);
  });
  it("página recarregada com outro valor: o banco manda, menos durante um salvamento", async () => {
    const { flow } = make(false, async () => ({ ok: true, enabled: true }));
    flow.sync(true);
    expect(flow.view().enabled).toBe(true);
    let release!: () => void;
    const slow = make(false, () => new Promise((r) => { release = () => r({ ok: true, enabled: true }); }));
    const p = slow.flow.toggle();
    slow.flow.sync(false);
    expect(slow.flow.view().saving).toBe(true);
    release(); await p;
  });
});

describe("o que a tela mostra", () => {
  const noop = vi.fn();
  const card = (presence?: { enabled: boolean }, status = "conectado") =>
    renderToStaticMarkup(createElement(GatewayChannelCard, {
      slug: "emp-a", card: { id: CH_A, status: status as "conectado", connectedAt: null }, connect: noop, disconnect: noop,
      ...(presence ? { presence: { enabled: presence.enabled, action: vi.fn() } } : {}),
    }));
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  it("canal WhatsApp pelo celular: mostra o controle com rótulo, descrição, estado e acessibilidade", () => {
    const html = card({ enabled: false });
    expect(html).toContain("data-presence-control");
    expect(text(html)).toContain("Mostrar digitando/gravando antes de responder");
    expect(text(html)).toContain("A Naya poderá mostrar “digitando…” ou “gravando áudio…” enquanto prepara a resposta");
    expect(html).toContain('role="switch"'); expect(html).toContain('aria-checked="false"'); expect(html).toContain("aria-labelledby"); expect(html).toContain("aria-describedby");
    expect(text(html)).toContain("Desligado");
  });
  it("estado inicial segue o banco: ligado só quando enabled", () => {
    expect(card({ enabled: true })).toContain('aria-checked="true"');
    expect(text(card({ enabled: true }))).toContain("Ligado");
    expect(card({ enabled: false })).toContain('aria-checked="false"');
  });
  it("aparece também com o WhatsApp desconectado, mas só quando a página passa o controle (e há canal)", () => {
    expect(card({ enabled: false }, "desconectado")).toContain("data-presence-control");
    expect(card()).not.toContain("data-presence-control"); // sem a opção, o card fica como era
    const semCanal = renderToStaticMarkup(createElement(GatewayChannelCard, { slug: "emp-a", card: null, connect: noop, disconnect: noop, presence: { enabled: false, action: vi.fn() } }));
    expect(semCanal).not.toContain("data-presence-control");
  });
  it("F55: o controle da IA aparece no card, com rótulo e descrição próprios, só quando a página passa a opção", () => {
    const html = renderToStaticMarkup(createElement(GatewayChannelCard, {
      slug: "emp-a", card: { id: CH_A, status: "conectado", connectedAt: null }, connect: noop, disconnect: noop,
      aiReply: { enabled: true, action: vi.fn() }, presence: { enabled: false, action: vi.fn() },
    }));
    expect(html).toContain("data-ai-reply-control"); expect(html).toContain("data-presence-control");
    expect(text(html)).toContain(AI_REPLY_TEXT.label); expect(text(html)).toContain("Desligado, as mensagens só chegam ao painel");
    expect(html.indexOf("data-ai-reply-control")).toBeLessThan(html.indexOf("data-presence-control")); // a IA vem antes do "digitando"
    expect(card({ enabled: false })).not.toContain("data-ai-reply-control");
    const page = readFileSync(join(process.cwd(), "src/app/c/[slug]/configuracoes/canais/page.tsx"), "utf8");
    expect(page).toContain("aiReply={{ enabled: gatewayAiReply, action: setWhatsAppGatewayAiReply }}");
  });
  it("a visão mostra salvando e erro de forma acessível", () => {
    const html = renderToStaticMarkup(createElement(GatewayPresenceView, { enabled: false, saving: true, error: "Não foi possível salvar. Tente de novo.", onToggle: noop }));
    expect(html).toContain('role="status"'); expect(html).toContain("Salvando…"); expect(html).toContain('role="alert"'); expect(html).toContain("disabled");
  });
  it("canais sem a opção são informados, com o motivo, e não ganham o controle (página)", () => {
    const page = readFileSync(join(process.cwd(), "src/app/c/[slug]/configuracoes/canais/page.tsx"), "utf8");
    expect(page).toContain("data-presence-unavailable");
    expect(page).toMatch(/whatsapp: "Mostrar digitando\/gravando antes de responder: indisponível neste canal\./);
    expect(page).toContain("marca a mensagem como lida e não pode ser cancelado");
    expect(page).toMatch(/instagram: "Mostrar digitando\/gravando antes de responder: não se aplica\./);
    expect(page).toContain("presence={{ enabled: gatewayPresence, action: setWhatsAppGatewayPresence }}");
    expect(page).toContain("presenceEnabled(");
    expect((page.match(/GatewayPresenceToggle/g) ?? []).length).toBe(0); // o controle só entra pelo card do WhatsApp pelo celular
  });
  it("a ação passa só o canal e o valor, nunca a empresa", () => {
    const actions = readFileSync(join(process.cwd(), "src/app/c/[slug]/configuracoes/actions.ts"), "utf8");
    const fn = actions.slice(actions.indexOf("export async function setWhatsAppGatewayPresence"), actions.indexOf("// Opções próprias do menu"));
    expect(fn).toContain('setGatewayPresence(str(form, "channel_id", 64), form.get("enabled") === "true")');
    expect(fn).not.toMatch(/client_id|slug/);
  });
});
