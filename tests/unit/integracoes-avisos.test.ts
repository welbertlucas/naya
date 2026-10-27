// Gatilho por webhook, fatia 1: assinatura, validação do aviso e o recebimento (src/lib/integration-events.ts e integration-receive.ts). Sem banco: o Store é em memória.
// Esta fatia só registra: nenhum teste aqui envia mensagem, e há um que prova que o aviso guardado não traz o telefone nem o e-mail.
import { describe, expect, it } from "vitest";
import { linkCheck, MAX_BODY, newKeyText, overLimit, parseEvent, phoneTail, signBody, verifySignature } from "@/lib/integration-events";
import { type Endpoint, type EventRow, receiveEvent, type Store } from "@/lib/integration-receive";

const KEY = "nya_chave-de-teste";
const NOW = new Date("2026-10-26T15:00:00.000Z");
const SEC = String(Math.floor(NOW.getTime() / 1000));
const EP = "11111111-1111-4111-8111-111111111111";
const CLIENTE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("assinatura", () => {
  const body = '{"id":"a"}';
  it("aceita a assinatura certa, com a hora do servidor", () => {
    expect(verifySignature(KEY, signBody(KEY, SEC, body), SEC, body, Number(SEC))).toEqual({ ok: true });
  });
  it("recusa: sem cabeçalho, data inválida, data fora da janela de 5 minutos (para os dois lados), corpo alterado, chave errada, assinatura mal formada", () => {
    const sig = signBody(KEY, SEC, body);
    expect(verifySignature(KEY, null, SEC, body, Number(SEC))).toMatchObject({ ok: false, reason: "sem_cabecalho" });
    expect(verifySignature(KEY, sig, null, body, Number(SEC))).toMatchObject({ ok: false, reason: "sem_cabecalho" });
    expect(verifySignature(KEY, sig, "abc", body, Number(SEC))).toMatchObject({ ok: false, reason: "data_invalida" });
    expect(verifySignature(KEY, signBody(KEY, String(Number(SEC) - 301), body), String(Number(SEC) - 301), body, Number(SEC))).toMatchObject({ ok: false, reason: "data_fora_da_janela" });
    expect(verifySignature(KEY, signBody(KEY, String(Number(SEC) + 301), body), String(Number(SEC) + 301), body, Number(SEC))).toMatchObject({ ok: false, reason: "data_fora_da_janela" });
    expect(verifySignature(KEY, sig, SEC, '{"id":"b"}', Number(SEC))).toMatchObject({ ok: false, reason: "assinatura_invalida" });
    expect(verifySignature("outra", sig, SEC, body, Number(SEC))).toMatchObject({ ok: false, reason: "assinatura_invalida" });
    for (const ruim of ["zzzz", "ab", sig.slice(2), `${sig}00`]) expect(verifySignature(KEY, ruim, SEC, body, Number(SEC)), ruim).toMatchObject({ ok: false, reason: "assinatura_invalida" });
  });
  it("a data entra na assinatura: trocar a data invalida (não dá para reaproveitar uma assinatura com outra hora)", () => {
    const sig = signBody(KEY, SEC, body);
    expect(verifySignature(KEY, sig, String(Number(SEC) + 1), body, Number(SEC))).toMatchObject({ ok: false, reason: "assinatura_invalida" });
  });
  it("maiúsculas na assinatura hexadecimal são aceitas", () => {
    expect(verifySignature(KEY, signBody(KEY, SEC, body).toUpperCase(), SEC, body, Number(SEC))).toEqual({ ok: true });
  });
});

describe("validação do aviso", () => {
  const ok = { id: "cobranca-8841", tipo: "cobranca.falhou", contato: { telefone: "+5527999999999", nome: "Carla" }, dados: { valor: "129,90", vencimento: "2026-10-30", plano: "Mensal", link: "https://pagamentos.empresa.com.br/abc" } };
  it("aceita o aviso completo e normaliza o telefone", () => {
    const r = parseEvent(ok);
    expect(r.ok && r.event).toMatchObject({ id: "cobranca-8841", type: "cobranca.falhou", contact: { phone: "5527999999999", name: "Carla", email: null }, link: { host: "pagamentos.empresa.com.br" }, test: false });
  });
  it("telefone sem o 55 e com máscara também vale; só e-mail também", () => {
    expect(parseEvent({ ...ok, contato: { telefone: "(27) 99999-9999" } })).toMatchObject({ ok: true, event: { contact: { phone: "5527999999999" } } });
    expect(parseEvent({ ...ok, contato: { email: "Carla@Exemplo.com" } })).toMatchObject({ ok: true, event: { contact: { phone: null, email: "carla@exemplo.com" } } });
  });
  it("recusa com mensagem clara: corpo que não é objeto, id ruim, tipo desconhecido, sem contato, telefone ou e-mail inválido", () => {
    const erro = (b: unknown) => { const r = parseEvent(b); return r.ok ? "" : r.error; };
    expect(erro(null)).toMatch(/objeto JSON/); expect(erro([])).toMatch(/objeto JSON/); expect(erro("x")).toMatch(/objeto JSON/);
    expect(erro({ ...ok, id: "" })).toMatch(/"id"/); expect(erro({ ...ok, id: "a b" })).toMatch(/"id"/); expect(erro({ ...ok, id: "x".repeat(101) })).toMatch(/"id"/);
    expect(erro({ ...ok, tipo: "outro" })).toMatch(/"tipo".*cobranca\.falhou/);
    expect(erro({ ...ok, contato: undefined })).toMatch(/"contato"/); expect(erro({ ...ok, contato: {} })).toMatch(/telefone ou e-mail/);
    expect(erro({ ...ok, contato: { telefone: "123" } })).toMatch(/telefone/); expect(erro({ ...ok, contato: { email: "sem-arroba" } })).toMatch(/e-mail/);
  });
  it("'dados' só aceita itens simples (texto, número, verdadeiro/falso), nomes minúsculos e até 20 itens", () => {
    const erro = (dados: unknown) => { const r = parseEvent({ ...ok, dados }); return r.ok ? "" : r.error; };
    expect(erro("texto")).toMatch(/objeto simples/); expect(erro([1])).toMatch(/objeto simples/);
    expect(erro({ lista: [1, 2] })).toMatch(/lista/); expect(erro({ obj: { a: 1 } })).toMatch(/obj/); expect(erro({ Maiuscula: "x" })).toMatch(/inválido/); expect(erro({ "a b": "x" })).toMatch(/inválido/);
    expect(erro(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, "x"])))).toMatch(/até 20/);
    expect(parseEvent({ ...ok, dados: { a: "x", b: 2, c: true } })).toMatchObject({ ok: true, event: { data: { a: "x", b: 2, c: true } } });
    expect(parseEvent({ ...ok, dados: undefined })).toMatchObject({ ok: true, event: { data: {} } });
  });
  it("o link precisa ser https, sem usuário e senha; http, javascript e lixo são recusados", () => {
    for (const link of ["http://x.com/a", "javascript:alert(1)", "não é link", "https://user:pw@x.com/a", "ftp://x.com"]) expect(parseEvent({ ...ok, dados: { link } }), link).toMatchObject({ ok: false });
  });
  it("aviso de teste é marcado pelo campo \"teste\"", () => {
    expect(parseEvent({ ...ok, teste: true })).toMatchObject({ ok: true, event: { test: true } });
    expect(parseEvent({ ...ok, teste: "sim" })).toMatchObject({ ok: true, event: { test: false } });
  });
  it("domínio do link: sem lista não vale nada; subdomínio de um domínio cadastrado vale; domínio parecido não", () => {
    const l = (h: string) => ({ url: `https://${h}/x`, host: h });
    expect(linkCheck(null, ["a.com"])).toBe("sem_link");
    expect(linkCheck(l("a.com"), [])).toBe("sem_lista");
    expect(linkCheck(l("a.com"), ["A.com"])).toBe("ok");
    expect(linkCheck(l("pagamentos.a.com"), ["a.com"])).toBe("ok");
    expect(linkCheck(l("a.com.golpe.io"), ["a.com"])).toBe("fora_da_lista");
    expect(linkCheck(l("xa.com"), ["a.com"])).toBe("fora_da_lista");
  });
  it("utilitários: limite por minuto, final do telefone e chave nova (32 bytes, com prefixo)", () => {
    expect(overLimit(29, 30)).toBe(false); expect(overLimit(30, 30)).toBe(true);
    expect(phoneTail("5527999991234")).toBe("1234"); expect(phoneTail(null)).toBeNull();
    const k = newKeyText(new Uint8Array(32).fill(7));
    expect(k.startsWith("nya_")).toBe(true); expect(k.length).toBe(4 + 43);
  });
});

// ---------- recebimento (Store em memória) ----------
function loja(over: { endpoint?: Partial<Endpoint> | null; key?: string | null; contact?: { id: string; opted_out_at: string | null } | null; recent?: number } = {}) {
  const events: EventRow[] = [];
  const calls = { touch: 0, findContact: 0, applied: [] as string[] };
  const endpoint: Endpoint | null = over.endpoint === null ? null : { id: EP, client_id: CLIENTE, status: "ativa", per_minute: 30, link_domains: ["pagamentos.empresa.com.br"], ...over.endpoint };
  const store: Store = {
    endpoint: async (id) => (endpoint && id === endpoint.id ? endpoint : null),
    signingKey: async () => (over.key === undefined ? KEY : over.key),
    recentCount: async () => over.recent ?? 0,
    findContact: async () => { calls.findContact++; return over.contact === undefined ? { id: "c1", opted_out_at: null } : over.contact; },
    insertEvent: async (row) => { if (events.some((e) => e.endpoint_id === row.endpoint_id && e.external_id === row.external_id)) return { ok: false, duplicate: true }; events.push(row); return { ok: true, id: `ev${events.length}` }; },
    touch: async () => { calls.touch++; },
    applyToList: async (id) => { calls.applied.push(id); },
  };
  return { store, events, calls };
}
const aviso = (over: Record<string, unknown> = {}) => ({ id: "cobranca-8841", tipo: "cobranca.falhou", contato: { telefone: "+5527999991234", nome: "Carla", email: "carla@exemplo.com" }, dados: { valor: "129,90", link: "https://pagamentos.empresa.com.br/abc" }, ...over });
const envia = (store: Store, body: unknown, over: Partial<{ endpointId: string; signature: string | null; timestamp: string | null; now: Date; raw: string }> = {}) => {
  const raw = over.raw ?? JSON.stringify(body);
  return receiveEvent(store, { endpointId: over.endpointId ?? EP, rawBody: raw, signature: over.signature === undefined ? signBody(KEY, SEC, raw) : over.signature, timestamp: over.timestamp === undefined ? SEC : over.timestamp, now: over.now ?? NOW });
};

describe("recebimento: o que é registrado", () => {
  it("aviso certo de contato conhecido: 202, registrado, ligado ao contato, e a integração marca o último aviso", async () => {
    const { store, events, calls } = loja();
    const r = await envia(store, aviso());
    expect(r).toMatchObject({ status: 202, body: { ok: true, id: "ev1", situacao: "registrado" } });
    expect(events[0]).toMatchObject({ client_id: CLIENTE, endpoint_id: EP, external_id: "cobranca-8841", event_type: "cobranca.falhou", is_test: false, status: "registrado", contact_id: "c1", contact_phone_tail: "1234", reason: null });
    expect(calls.touch).toBe(1);
  });
  it("o aviso guardado NÃO traz o telefone nem o e-mail inteiros: só o nome, os dados e o domínio do link", async () => {
    const { store, events } = loja();
    await envia(store, aviso());
    const texto = JSON.stringify(events[0]);
    expect(texto).not.toContain("5527999991234"); expect(texto).not.toContain("carla@exemplo.com");
    expect(events[0].payload).toEqual({ contato: { nome: "Carla" }, dados: { valor: "129,90", link: "https://pagamentos.empresa.com.br/abc" }, link_host: "pagamentos.empresa.com.br" });
  });
  it("contato desconhecido: registrado com o aviso de que nada será enviado; contato que pediu SAIR: idem, ligado a ele", async () => {
    const a = loja({ contact: null }); const r1 = await envia(a.store, aviso());
    expect(r1).toMatchObject({ status: 202, body: { situacao: "contato_desconhecido" } }); expect(a.events[0]).toMatchObject({ status: "contato_desconhecido", contact_id: null }); expect(a.events[0].reason).toMatch(/nada será enviado/);
    const b = loja({ contact: { id: "c9", opted_out_at: "2026-10-01T00:00:00Z" } }); const r2 = await envia(b.store, aviso());
    expect(r2).toMatchObject({ status: 202, body: { situacao: "contato_descadastrado" } }); expect(b.events[0]).toMatchObject({ status: "contato_descadastrado", contact_id: "c9" });
  });
  it("aviso de teste: registrado sem procurar contato, com o motivo 'aviso de teste'", async () => {
    const { store, events, calls } = loja();
    expect(await envia(store, aviso({ id: "teste-1", teste: true }))).toMatchObject({ status: 202 });
    expect(calls.findContact).toBe(0); expect(events[0]).toMatchObject({ is_test: true, status: "registrado", contact_id: null, contact_phone_tail: null, reason: "aviso de teste" });
  });
  it("link: sem domínio cadastrado ou fora da lista fica registrado com o motivo de que não poderá ser enviado; dentro da lista, sem motivo", async () => {
    const dentro = loja(); await envia(dentro.store, aviso()); expect(dentro.events[0].reason).toBeNull();
    const fora = loja({ endpoint: { link_domains: ["outra.com"] } }); await envia(fora.store, aviso()); expect(fora.events[0].reason).toMatch(/fora dos domínios/);
    const sem = loja({ endpoint: { link_domains: [] } }); await envia(sem.store, aviso()); expect(sem.events[0].reason).toMatch(/sem domínio cadastrado/);
  });
  it("o mesmo aviso de novo (mesmo id): 200 'duplicado', sem registrar outra vez nem mexer no último aviso", async () => {
    const { store, events, calls } = loja();
    await envia(store, aviso()); const r = await envia(store, aviso());
    expect(r).toEqual({ status: 200, body: { ok: true, duplicado: true } }); expect(events).toHaveLength(1); expect(calls.touch).toBe(1);
  });
});

describe("recebimento: o que é recusado", () => {
  it("integração desconhecida, id mal formado, pausada, chave ilegível, sem assinatura, assinatura errada e data velha: TODOS dão a mesma resposta 401 (não revela o que existe)", async () => {
    const igual = { status: 401, body: { ok: false, error: "não autorizado" } };
    const raw = JSON.stringify(aviso());
    const casos: [string, Awaited<ReturnType<typeof envia>>][] = [
      ["desconhecida", await envia(loja({ endpoint: null }).store, aviso())],
      ["id ruim", await envia(loja().store, aviso(), { endpointId: "nao-e-uuid" })],
      ["pausada", await envia(loja({ endpoint: { status: "pausada" } }).store, aviso())],
      ["sem chave", await envia(loja({ key: null }).store, aviso())],
      ["sem assinatura", await envia(loja().store, aviso(), { signature: null })],
      ["assinatura errada", await envia(loja().store, aviso(), { signature: signBody("outra", SEC, raw) })],
      ["data velha", await envia(loja().store, aviso(), { timestamp: String(Number(SEC) - 600), signature: signBody(KEY, String(Number(SEC) - 600), raw) })],
    ];
    for (const [nome, r] of casos) expect(r, nome).toEqual(igual);
  });
  it("nada é registrado quando a autenticação falha", async () => {
    const { store, events, calls } = loja();
    await envia(store, aviso(), { signature: "0".repeat(64) });
    expect(events).toHaveLength(0); expect(calls.touch).toBe(0); expect(calls.findContact).toBe(0);
  });
  it("corpo autêntico mas inválido: 400 com a mensagem do problema (JSON quebrado ou aviso fora do formato)", async () => {
    const { store, events } = loja();
    const quebrado = await envia(store, null, { raw: "{ não é json" });
    expect(quebrado).toMatchObject({ status: 400, body: { ok: false, error: expect.stringMatching(/JSON/) } });
    const semTipo = await envia(store, aviso({ tipo: "x" }));
    expect(semTipo).toMatchObject({ status: 400, body: { error: expect.stringMatching(/"tipo"/) } });
    expect(events).toHaveLength(0);
  });
  it("corpo grande demais: 413, antes de qualquer leitura da integração", async () => {
    const { store } = loja();
    const r = await envia(store, null, { raw: "x".repeat(MAX_BODY + 1) });
    expect(r.status).toBe(413);
  });
  it("limite por minuto: 429 com Retry-After, sem registrar", async () => {
    const { store, events } = loja({ endpoint: { per_minute: 5 }, recent: 5 });
    const r = await envia(store, aviso());
    expect(r.status).toBe(429); expect(r.headers).toEqual({ "Retry-After": "30" }); expect(events).toHaveLength(0);
    expect((await envia(loja({ endpoint: { per_minute: 5 }, recent: 4 }).store, aviso())).status).toBe(202);
  });
  it("falha ao gravar: 500 sem detalhe interno", async () => {
    const { store } = loja();
    store.insertEvent = async () => ({ ok: false, error: "xyz" });
    expect(await envia(store, aviso())).toEqual({ status: 500, body: { ok: false, error: "não foi possível registrar o aviso" } });
  });
});
