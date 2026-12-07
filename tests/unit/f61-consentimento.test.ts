// F61 (LGPD): cadastro manual e importação de planilha não registram um aceite que a pessoa não deu. O aceite vem dela mesma:
// quando escreve num canal, agenda ou é indicada. Um cadastro feito antes pela equipe ganha o aceite na primeira vez que ela fala; aceite antigo não muda.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { Candidate } from "@/lib/contact-match-rules";
const { resolveContact, ContactPool } = await import("@/lib/contact-resolve");
const { db, resetDb, memClient } = await import("./_memdb");

const cand = (o: Partial<Candidate> & { id: string }): Candidate => ({ name: null, phone: null, email: null, cpf: null, birthday: null, needs_review: false, tags: [], ...o });

describe("F61: aceite de contato", () => {
  beforeEach(() => resetDb());

  it("cadastro manual e importação de planilha não passam aceite ao criar o contato", () => {
    const src = readFileSync("src/app/c/[slug]/actions.ts", "utf8");
    expect(src).not.toMatch(/consent:\s*\{\s*channel:\s*"cadastro manual"/);
    expect(src).not.toMatch(/consent:\s*\{\s*channel:\s*"importação de planilha"/);
  });

  it("contato criado sem aceite fica sem consent_at", async () => {
    await resolveContact(memClient, "c1", { name: "Ana Lima", phone: "11 99999-0101", source: "outro" }, { origin: "atendente", pool: new ContactPool() });
    expect(db.contacts[0].consent_at).toBeUndefined();
    expect(db.contacts[0].consent_channel).toBeUndefined();
  });

  it("cadastro feito pela equipe ganha o aceite quando a pessoa escreve pela primeira vez", async () => {
    db.contacts = [{ id: "k1", client_id: "c1", name: "Ana Lima", phone: "5511999990101", consent_at: null }];
    const pool = new ContactPool([cand({ id: "k1", name: "Ana Lima", phone: "5511999990101", consent_at: null })]);
    const r = await resolveContact(memClient, "c1", { phone: "5511999990101", source: "organico", consent: { channel: "whatsapp" }, channel: { kind: "whatsapp", id: "5511999990101" } }, { origin: "canal", onStrong: "reutilizar", pool });
    expect(r.decision).toBe("reutilizar");
    expect(db.contacts[0].consent_at).toEqual(expect.any(String));
    expect(db.contacts[0].consent_channel).toBe("whatsapp");
  });

  it("aceite já registrado não é trocado", async () => {
    db.contacts = [{ id: "k1", client_id: "c1", name: "Ana Lima", phone: "5511999990101", consent_at: "2026-01-01T00:00:00.000Z", consent_channel: "agendamento online" }];
    const pool = new ContactPool([cand({ id: "k1", name: "Ana Lima", phone: "5511999990101", consent_at: "2026-01-01T00:00:00.000Z" })]);
    await resolveContact(memClient, "c1", { phone: "5511999990101", source: "organico", consent: { channel: "whatsapp" }, channel: { kind: "whatsapp", id: "5511999990101" } }, { origin: "canal", onStrong: "reutilizar", pool });
    expect(db.contacts[0]).toMatchObject({ consent_at: "2026-01-01T00:00:00.000Z", consent_channel: "agendamento online" });
  });
});
