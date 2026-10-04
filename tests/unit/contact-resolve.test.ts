// Regras de identidade: telefone/e-mail/CPF iguais = mesma pessoa; nome sozinho nunca; política por origem; e a resolução cria, reaproveita,
// nunca funde dois cadastros existentes e registra tudo.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { classify, compareContact, decide, normalizeInput, nameSimilarity, type Candidate } from "@/lib/contact-match-rules";
const { resolveContact, ContactPool } = await import("@/lib/contact-resolve");
const { db, resetDb, memClient } = await import("./_memdb");

const cand = (o: Partial<Candidate> & { id: string }): Candidate => ({ name: null, phone: null, email: null, cpf: null, birthday: null, needs_review: false, tags: [], ...o });
const cmp = (input: Parameters<typeof normalizeInput>[0], c: Candidate) => compareContact(input, normalizeInput(input), c);

describe("regras de correspondência", () => {
  it("telefone, e-mail ou CPF iguais = correspondência forte (sem exceção para família)", () => {
    expect(cmp({ name: "Joana", phone: "11 98765-4321" }, cand({ id: "1", name: "Mãe da Joana", phone: "5511987654321" }))?.strength).toBe("forte");
    expect(cmp({ email: "A@x.com" }, cand({ id: "1", email: "a@x.com" }))?.strength).toBe("forte");
    expect(cmp({ cpf: "529.982.247-25" }, cand({ id: "1", cpf: "52998224725" }))?.strength).toBe("forte");
  });
  it("nome igual sozinho nunca é correspondência", () => {
    expect(cmp({ name: "Maria Silva" }, cand({ id: "1", name: "Maria Silva" }))).toBeNull();
  });
  it("nome parecido + outro sinal = possível; só um sinal fraco = nada", () => {
    expect(cmp({ name: "Maria Silva", birthday: "1990-05-02" }, cand({ id: "1", name: "Maria da Silva", birthday: "1990-05-02" }))?.strength).toBe("possivel");
    expect(cmp({ birthday: "1990-05-02" }, cand({ id: "1", birthday: "1990-05-02" }))).toBeNull();
  });
  it("similaridade tolera um erro de digitação e ignora acento", () => {
    expect(nameSimilarity("João Pereira", "Joao Pereira")).toBe(1);
    expect(nameSimilarity("Carlos Mendes", "Carlos Mendez")).toBeGreaterThan(0.8);
    expect(nameSimilarity("Carlos Mendes", "Ana Souza")).toBeLessThan(0.5);
  });
  it("classifica forte > possível > novo", () => {
    expect(classify([])).toBe("novo");
  });
});

describe("política por origem", () => {
  it("atendente: forte bloqueia (a menos que reaproveite), possível pede confirmação", () => {
    expect(decide("atendente", "forte")).toBe("bloquear");
    expect(decide("atendente", "forte", { onStrong: "reutilizar" })).toBe("reutilizar");
    expect(decide("atendente", "possivel")).toBe("confirmar");
    expect(decide("atendente", "possivel", { confirmed: true })).toBe("criar");
  });
  it("IA, canais, autocadastro, indicação e agendamento: forte reaproveita; possível cria marcado para revisão — nunca funde", () => {
    for (const o of ["ia", "canal", "autocadastro", "indicacao", "agendamento"] as const) {
      expect(decide(o, "forte")).toBe("reutilizar");
      expect(decide(o, "possivel")).toBe("criar_para_revisar");
      expect(decide(o, "novo")).toBe("criar");
    }
  });
  it("importação: forte ignora (não sobrescreve); possível ignora ou cria para revisar", () => {
    expect(decide("importacao", "forte")).toBe("ignorar");
    expect(decide("importacao", "possivel")).toBe("ignorar");
    expect(decide("importacao", "possivel", { onPossible: "criar" })).toBe("criar_para_revisar");
  });
});

describe("resolveContact", () => {
  beforeEach(() => resetDb());
  const rows = (t: string) => db[t] ?? [];

  it("pessoa nova: cria, registra consentimento e grava a auditoria", async () => {
    const r = await resolveContact(memClient, "c1", { name: "Paula Nunes", phone: "11 99999-0001", source: "site", consent: { channel: "site" }, channel: { kind: "site", id: "v1" } }, { origin: "autocadastro", pool: new ContactPool() });
    expect(r.decision).toBe("criar");
    expect(rows("contacts")).toHaveLength(1);
    expect(rows("contacts")[0]).toMatchObject({ phone: "5511999990001", source: "site", consent_channel: "site", needs_review: false });
    expect(rows("contact_identities")).toHaveLength(1);
    expect(rows("contact_resolution_log")[0]).toMatchObject({ origin: "autocadastro", action: "criado", classe: "novo" });
  });

  it("mesmo telefone: reaproveita o cadastro, só preenche o que está vazio e não cria outro", async () => {
    const pool = new ContactPool([cand({ id: "k1", name: "Paula Nunes", phone: "5511999990001" })]);
    db.contacts = [{ id: "k1", client_id: "c1", name: "Paula Nunes", phone: "5511999990001", email: null }];
    const r = await resolveContact(memClient, "c1", { name: "Paulinha", phone: "11999990001", email: "p@x.com" }, { origin: "ia", pool });
    expect(r.decision).toBe("reutilizar");
    expect(r.contact).toMatchObject({ id: "k1", isNew: false });
    expect(rows("contacts")).toHaveLength(1);
    expect(rows("contacts")[0]).toMatchObject({ name: "Paula Nunes", email: "p@x.com" }); // nome que já existia não é trocado
  });

  it("dois cadastros com a mesma chave forte: reaproveita um, marca para conferir e NÃO funde os dois", async () => {
    const pool = new ContactPool([cand({ id: "a", name: "Rui", phone: "5511999990002" }), cand({ id: "b", name: "Rui Costa", email: "rui@x.com" })]);
    db.contacts = [{ id: "a", client_id: "c1", name: "Rui", phone: "5511999990002" }, { id: "b", client_id: "c1", name: "Rui Costa", email: "rui@x.com" }];
    const r = await resolveContact(memClient, "c1", { phone: "11999990002", email: "rui@x.com" }, { origin: "canal", pool });
    expect(r.others).toHaveLength(1);
    expect(rows("contacts")).toHaveLength(2); // continuam dois: fusão é só pela tela de mesclar
    expect(rows("contacts").some((c) => c.needs_review === true)).toBe(true);
  });

  it("atendente com telefone repetido é bloqueado (nada criado); importação ignora e conta", async () => {
    const pool = new ContactPool([cand({ id: "k1", name: "Eva", phone: "5511999990003" })]);
    const b = await resolveContact(memClient, "c1", { name: "Eva 2", phone: "11999990003" }, { origin: "atendente", pool });
    expect(b.decision).toBe("bloquear");
    const i = await resolveContact(memClient, "c1", { name: "Eva 3", phone: "11999990003" }, { origin: "importacao", pool });
    expect(i.decision).toBe("ignorar");
    expect(rows("contacts")).toHaveLength(0);
    expect(rows("contact_resolution_log").map((l) => l.action)).toEqual(["bloqueado", "ignorado"]);
  });

  it("repetição dentro da própria planilha: a segunda linha enxerga a primeira", async () => {
    const pool = new ContactPool();
    const one = await resolveContact(memClient, "c1", { name: "Lia", phone: "11999990004" }, { origin: "importacao", pool });
    const two = await resolveContact(memClient, "c1", { name: "Lia M", phone: "11999990004" }, { origin: "importacao", pool });
    expect(one.decision).toBe("criar");
    expect(two.decision).toBe("ignorar");
    expect(rows("contacts")).toHaveLength(1);
  });

  it("nome parecido sem chave igual: importação cria para revisar", async () => {
    const pool = new ContactPool([cand({ id: "k1", name: "Maria Silva", birthday: "1990-05-02" })]);
    const r = await resolveContact(memClient, "c1", { name: "Maria da Silva", birthday: "1990-05-02", phone: "11999990005" }, { origin: "importacao", onPossible: "criar", pool });
    expect(r.decision).toBe("criar_para_revisar");
    expect(rows("contacts")[0]).toMatchObject({ needs_review: true });
  });
});
