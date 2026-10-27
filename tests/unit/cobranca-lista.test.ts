// Disparo para inadimplentes, parte 2a: texto da cobrança, quem fica de fora da lista e a ligação do recebimento com a lista (src/lib/dispatch-rules.ts e integration-receive.ts).
// Sem banco: o Store é em memória. Nada aqui envia mensagem.
import { describe, expect, it } from "vitest";
import { buildListView, chargeVars, checkChargeText, DEFAULT_CHARGE_TEXT, eligibility, type ItemRow, type ItemState, linkStateOf, renderCharge } from "@/lib/dispatch-rules";
import { signBody } from "@/lib/integration-events";
import { type EventRow, receiveEvent, type Store } from "@/lib/integration-receive";

const NOW = new Date("2026-10-26T15:00:00Z");

describe("texto da cobrança", () => {
  it("a sugestão da Naya passa, sem avisos de tom", () => {
    expect(checkChargeText(DEFAULT_CHARGE_TEXT)).toEqual({ ok: true, warnings: [] });
  });
  it("curto, longo ou com variável desconhecida é recusado, com a mensagem do problema", () => {
    expect(checkChargeText("Oi {nome}")).toMatchObject({ ok: false, error: expect.stringMatching(/pelo menos 20/) });
    expect(checkChargeText("x".repeat(1001))).toMatchObject({ ok: false, error: expect.stringMatching(/até 1000/) });
    expect(checkChargeText("Oi {nome}, seu CPF {cpf} está pendente de pagamento.")).toMatchObject({ ok: false, error: expect.stringMatching(/\{cpf\}/) });
  });
  it("link escrito no texto é recusado (iria igual para todos e escaparia dos domínios), inclusive entre chaves no lugar de {link}", () => {
    const fixo = DEFAULT_CHARGE_TEXT.replace("{link}", "{https://evo-totem.w12app.com.br/worldgym/16/site/checkout/WbppjB3c8aynmNHNjZMOzw%3D%3D}");
    expect(checkChargeText(fixo)).toMatchObject({ ok: false, error: expect.stringMatching(/use \{link\}/) });
    expect(checkChargeText(DEFAULT_CHARGE_TEXT.replace("{link}", "https://pagar.exemplo.com/x"))).toMatchObject({ ok: false });
    expect(checkChargeText(DEFAULT_CHARGE_TEXT.replace("{link}", "www.exemplo.com"))).toMatchObject({ ok: false });
  });
  it("qualquer coisa entre chaves que não é variável é recusada, mesmo longa ou com espaço", () => {
    expect(checkChargeText(`Oi {nome}, o valor é {${"x".repeat(60)}} hoje.`)).toMatchObject({ ok: false, error: expect.stringMatching(/desconhecida/) });
    expect(checkChargeText("Oi {nome}, o valor é { valor } hoje, combinado?")).toMatchObject({ ok: false, error: expect.stringMatching(/desconhecida/) });
  });
  it("palavras de ameaça ou exposição não bloqueiam, mas viram aviso para o dono revisar", () => {
    const r = checkChargeText("Oi {nome}, último aviso antes do protesto da dívida de {valor}.");
    expect(r.ok).toBe(true);
    expect(r.ok && r.warnings.join(" ")).toMatch(/protesto.*último aviso|último aviso.*protesto/);
  });
});

describe("variáveis e mensagem final", () => {
  it("vencimento ISO vira dd/mm/aaaa, número em valor vira reais, texto fica como veio; o nome da empresa entra sempre", () => {
    expect(chargeVars({ valor: 129.9, vencimento: "2026-10-30", plano: "Mensal", nome: "Carla", link: "https://x.com/a", outro: "ignorado" }, "Studio")).toEqual({
      empresa: "Studio", valor: (129.9).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }), vencimento: "30/10/2026", plano: "Mensal", nome: "Carla", link: "https://x.com/a",
    });
    expect(chargeVars({ valor: "129,90", vencimento: "30/10" }, "S")).toMatchObject({ valor: "129,90", vencimento: "30/10" });
    expect(chargeVars({ empresa: "Falsa" }, "Studio").empresa).toBe("Studio"); // o aviso não troca o nome da empresa
  });
  it("variável sem valor fica no texto e aparece em 'missing' (a mensagem não sai)", () => {
    expect(renderCharge("Oi {nome}, valor {valor}, link {link}", { nome: "Carla", valor: "" })).toEqual({ text: "Oi Carla, valor {valor}, link {link}", missing: ["valor", "link"] });
  });
});

describe("quem fica de fora", () => {
  const base: ItemState = { status: "incluido", reason: null, textOk: true, optedOut: false, inService: false, lastSentAt: null, link: "ok", missing: [], now: NOW };
  it("incluído, sem impedimento: receberia", () => expect(eligibility(base)).toEqual({ ok: true }));
  it("cada razão, na ordem: pago, tirado pelo dono, pediu para sair, em atendimento (C10), cobrança recente (C6), link e variável faltando", () => {
    expect(eligibility({ ...base, status: "cancelado", reason: "pago, segundo o sistema do negócio", optedOut: true })).toEqual({ ok: false, reason: "pago, segundo o sistema do negócio" });
    expect(eligibility({ ...base, status: "removido_pelo_dono", optedOut: true })).toEqual({ ok: false, reason: "você tirou da lista" });
    expect(eligibility({ ...base, textOk: false, optedOut: true })).toEqual({ ok: false, reason: "a mensagem da cobrança precisa de correção" });
    expect(eligibility({ ...base, optedOut: true, inService: true })).toEqual({ ok: false, reason: "pediu para não receber mensagens" });
    expect(eligibility({ ...base, inService: true })).toEqual({ ok: false, reason: "em atendimento com a equipe" });
    expect(eligibility({ ...base, lastSentAt: "2026-10-20T15:00:01Z" }).ok).toBe(false);
    expect(eligibility({ ...base, link: "sem_lista" })).toMatchObject({ ok: false, reason: expect.stringMatching(/cadastre o domínio/) });
    expect(eligibility({ ...base, link: "fora_da_lista" })).toMatchObject({ ok: false, reason: expect.stringMatching(/fora dos domínios/) });
    expect(eligibility({ ...base, missing: ["link"] })).toEqual({ ok: false, reason: "o aviso não trouxe {link}" });
  });
  it("intervalo de 7 dias: 6 dias e 23 h ainda está fora; 7 dias exatos já pode", () => {
    expect(eligibility({ ...base, lastSentAt: "2026-10-19T16:00:00Z" }).ok).toBe(false);
    expect(eligibility({ ...base, lastSentAt: "2026-10-19T15:00:00Z" }).ok).toBe(true);
  });
  it("link: só https; domínio cadastrado ou subdomínio dele; sem cadastro, nenhum vale; sem link é 'sem_link'", () => {
    expect(linkStateOf("https://pag.empresa.com.br/x", ["empresa.com.br"])).toBe("ok");
    expect(linkStateOf("https://empresa.com.br.golpe.com/x", ["empresa.com.br"])).toBe("fora_da_lista");
    expect(linkStateOf("http://empresa.com.br/x", ["empresa.com.br"])).toBe("fora_da_lista");
    expect(linkStateOf("https://empresa.com.br/x", [])).toBe("sem_lista");
    expect(linkStateOf("não é link", ["empresa.com.br"])).toBe("fora_da_lista");
    expect(linkStateOf(undefined, ["empresa.com.br"])).toBe("sem_link");
  });
});

describe("a lista como o dono vê", () => {
  const item = (over: Partial<ItemRow>): ItemRow => ({
    id: "i1", contact_id: "c1", status: "incluido", reason: null, events_count: 1, updated_at: "2026-10-26T10:00:00Z",
    vars: { nome: "Carla", valor: "129,90", vencimento: "2026-10-30", plano: "Mensal", link: "https://pag.empresa.com.br/a" },
    contact: { name: "Carla Mendes", phone: "5527999991234", opted_out_at: null }, ...over,
  });
  const ctx = { body: "Oi {nome}, {valor} da {empresa}: {link}", empresa: "Studio", domains: ["empresa.com.br"], inService: new Set<string>(), lastSent: new Map<string, string>(), now: NOW };
  it("mensagem preenchida, nome do contato e só os 4 últimos dígitos do telefone; quem receberia vem antes; contagens", () => {
    const v = buildListView([
      item({ id: "fora", contact_id: "c2", updated_at: "2026-10-26T12:00:00Z", contact: { name: "Bruno", phone: "5527988887777", opted_out_at: "2026-10-01T00:00:00Z" } }),
      item({}),
    ], ctx);
    expect(v.ready).toBe(1); expect(v.out).toBe(1);
    expect(v.entries[0]).toMatchObject({ id: "i1", name: "Carla Mendes", phoneTail: "1234", message: "Oi Carla, 129,90 da Studio: https://pag.empresa.com.br/a", eligibility: { ok: true } });
    expect(v.entries[1]).toMatchObject({ id: "fora", eligibility: { ok: false, reason: "pediu para não receber mensagens" } });
    expect(JSON.stringify(v)).not.toContain("5527999991234");
  });
  it("em atendimento e cobrança recente vêm do contexto calculado na hora", () => {
    expect(buildListView([item({})], { ...ctx, body: DEFAULT_CHARGE_TEXT.replace("{link}", "https://fixo.com/a") }).entries[0].eligibility).toEqual({ ok: false, reason: "a mensagem da cobrança precisa de correção" });
    expect(buildListView([item({})], { ...ctx, inService: new Set(["c1"]) }).entries[0].eligibility).toEqual({ ok: false, reason: "em atendimento com a equipe" });
    expect(buildListView([item({})], { ...ctx, lastSent: new Map([["c1", "2026-10-25T00:00:00Z"]]) }).entries[0].eligibility.ok).toBe(false);
  });
});

describe("recebimento → lista", () => {
  const KEY = "nya_chave", EP = "6f1c2b9e-4a7d-4c1e-9b2a-1d3e5f7a9b0c", SEC = String(Math.floor(NOW.getTime() / 1000));
  function loja(contact: { id: string; opted_out_at: string | null } | null = { id: "c1", opted_out_at: null }) {
    const events: EventRow[] = [];
    const applied: string[] = [];
    const store: Store = {
      endpoint: async () => ({ id: EP, client_id: "cli", status: "ativa", per_minute: 30, link_domains: ["empresa.com.br"] }),
      signingKey: async () => KEY, recentCount: async () => 0, findContact: async () => contact,
      insertEvent: async (row) => { events.push(row); return { ok: true, id: `ev${events.length}` }; },
      touch: async () => {}, applyToList: async (id) => { applied.push(id); },
    };
    return { store, events, applied };
  }
  const envia = (store: Store, body: object) => { const raw = JSON.stringify(body); return receiveEvent(store, { endpointId: EP, rawBody: raw, signature: signBody(KEY, SEC, raw), timestamp: SEC, now: NOW }); };
  const aviso = (over: object = {}) => ({ id: "c-1", tipo: "cobranca.falhou", contato: { telefone: "+5527999991234", nome: "Carla" }, dados: { valor: "129,90" }, ...over });

  it("cobrança que falhou e cobrança paga de contato conhecido entram na lista (inclusive de quem pediu para sair: a tela mostra por que fica de fora)", async () => {
    const a = loja(); await envia(a.store, aviso()); await envia(a.store, aviso({ id: "c-2", tipo: "cobranca.paga" }));
    expect(a.applied).toEqual(["ev1", "ev2"]);
    const b = loja({ id: "c9", opted_out_at: "2026-10-01T00:00:00Z" }); await envia(b.store, aviso()); expect(b.applied).toEqual(["ev1"]);
  });
  it("não entram: aviso de teste, contato desconhecido e outros tipos", async () => {
    const a = loja(); await envia(a.store, aviso({ teste: true })); await envia(a.store, aviso({ id: "x", tipo: "checkout.abandonado" })); await envia(a.store, aviso({ id: "y", tipo: "aviso.personalizado" }));
    expect(a.applied).toEqual([]);
    const b = loja(null); await envia(b.store, aviso()); expect(b.applied).toEqual([]);
  });
  it("se a lista falhar, o aviso continua registrado e a resposta é 202 (o sistema do cliente não reenvia)", async () => {
    const a = loja(); a.store.applyToList = async () => { throw new Error("banco fora"); };
    const erro = console.error; console.error = () => {};
    try { expect(await envia(a.store, aviso())).toMatchObject({ status: 202 }); } finally { console.error = erro; }
    expect(a.events).toHaveLength(1);
  });
  it("banco sem a migration da parte 2a: cobranca.paga recebe 400 claro, sem 500", async () => {
    const a = loja(); a.store.insertEvent = async () => ({ ok: false, error: "23514" });
    expect(await envia(a.store, aviso({ tipo: "cobranca.paga" }))).toEqual({ status: 400, body: { ok: false, error: "O tipo cobranca.paga ainda não está disponível." } });
  });
});
