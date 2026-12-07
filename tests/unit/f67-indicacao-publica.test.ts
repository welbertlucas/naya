// F67: cadastro público de quem chegou por link de indicação (/indicacao/<código>), sem login.
// Prova que tudo vai para a empresa do código (nunca do formulário), que robô, aceite e dados inválidos não gravam,
// e as regras de indicação: autoindicação, quem já era cliente e indicação repetida.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAdmin, form, landing, REDIRECT } from "../support/fake-admin";

const h = vi.hoisted(() => ({
  admin: null as unknown as ReturnType<typeof import("../support/fake-admin").fakeAdmin>,
  resolved: null as unknown,
  resolveArgs: [] as unknown[][],
}));
vi.mock("next/navigation", () => ({ redirect: REDIRECT }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.admin.db }));
vi.mock("@/lib/contact-resolve", () => ({
  resolveContact: async (...args: unknown[]) => { h.resolveArgs.push(args); if (h.resolved instanceof Error) throw h.resolved; return h.resolved; },
}));

const { joinReferral } = await import("@/app/indicacao/[code]/actions");

const PROGRAM = { id: "prog-1", active: true, name: "Indique", friend_reward_type: "desconto_pct", friend_reward_value: 10, friend_reward_description: null, reward_valid_days: 30, friend: null };
const base = (extra: Record<string, string> = {}) => form({ code: "MARIA-10", nome: "João Lima", whatsapp: "61 98888-7777", aceite: "on", ...extra });
const inserted = (t: string) => h.admin.writes.filter((w) => w.table === t && w.op === "insert").map((w) => w.payload!);

beforeEach(() => {
  h.admin = fakeAdmin();
  h.admin.seed("referrers", { id: "ref-1", code: "MARIA-10", client_id: "empresa-A", program_id: "prog-1", contact_id: "c-maria", active: true, referral_programs: PROGRAM });
  h.resolved = { contact: { id: "c-joao", isNew: true, identityAttached: false } };
  h.resolveArgs = [];
});

describe("joinReferral", () => {
  it("cadastra o indicado na empresa do código, com presente e lembrete; empresa do formulário é ignorada", async () => {
    expect(await landing(joinReferral(base({ client_id: "empresa-B" })))).toBe("/indicacao/MARIA-10?ok=1");
    expect(h.resolveArgs[0][1]).toBe("empresa-A");
    expect(inserted("referrals")[0]).toMatchObject({ client_id: "empresa-A", program_id: "prog-1", referrer_id: "ref-1", referred_contact_id: "c-joao", status: "lead", invalid_reason: null });
    expect(inserted("referral_rewards")[0]).toMatchObject({ client_id: "empresa-A", beneficiary: "indicado", contact_id: "c-joao", value: null, expires_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(inserted("crm_tasks")[0]).toMatchObject({ client_id: "empresa-A", contact_id: "c-joao", kind: "contato_equipe" });
    expect(h.admin.writes.every((w) => !JSON.stringify(w.payload ?? {}).includes("empresa-B"))).toBe(true);
  });

  it("o código é limpo (maiúsculas, só letras, números e hífen) antes de procurar", async () => {
    await landing(joinReferral(base({ code: " maria-10';" })));
    expect(inserted("referrals")).toHaveLength(1);
  });

  it("campo escondido preenchido (robô): responde 'ok' sem gravar nada", async () => {
    expect(await landing(joinReferral(base({ site: "x" })))).toContain("ok=1");
    expect(h.admin.writes).toEqual([]);
    expect(h.resolveArgs).toEqual([]);
  });

  it.each([
    ["sem nome", { nome: "" }, "erro=dados"],
    ["telefone inválido", { whatsapp: "999" }, "erro=dados"],
    ["sem aceite", { aceite: "" }, "erro=aceite"],
    ["código inexistente", { code: "NAO-EXISTE" }, "erro=link"],
  ])("%s: não grava", async (_n, extra, erro) => {
    expect(await landing(joinReferral(base(extra)))).toContain(erro);
    expect(h.admin.writes).toEqual([]);
  });

  it("indicador desativado ou programa pausado: link inválido, sem gravar", async () => {
    h.admin.rows("referrers")[0].active = false;
    expect(await landing(joinReferral(base()))).toContain("erro=link");
    h.admin.rows("referrers")[0].active = true;
    h.admin.rows("referrers")[0].referral_programs = { ...PROGRAM, active: false };
    expect(await landing(joinReferral(base()))).toContain("erro=link");
    expect(h.admin.writes).toEqual([]);
  });

  it("a pessoa não pode indicar a si mesma", async () => {
    h.resolved = { contact: { id: "c-maria", isNew: false, identityAttached: false } };
    expect(await landing(joinReferral(base()))).toContain("erro=proprio");
    expect(inserted("referrals")).toEqual([]);
  });

  it("quem já era cliente (já compareceu) entra como indicação inválida, sem presente e sem lembrete", async () => {
    h.resolved = { contact: { id: "c-joao", isNew: false, identityAttached: false } };
    h.admin.seed("appointments", { contact_id: "c-joao", status: "compareceu" });
    await landing(joinReferral(base()));
    expect(inserted("referrals")[0]).toMatchObject({ status: "invalida", invalid_reason: "já era cliente" });
    expect(inserted("referral_rewards")).toEqual([]);
    expect(inserted("crm_tasks")).toEqual([]);
  });

  it("indicação repetida da mesma pessoa na mesma empresa: não duplica", async () => {
    h.resolved = { contact: { id: "c-joao", isNew: false, identityAttached: false } };
    h.admin.seed("referrals", { client_id: "empresa-A", referred_contact_id: "c-joao" });
    expect(await landing(joinReferral(base()))).toContain("ok=1");
    expect(inserted("referrals")).toEqual([]);
  });

  it("falha ao salvar o contato: avisa e não cria indicação", async () => {
    h.resolved = new Error("banco fora");
    expect(await landing(joinReferral(base()))).toContain("erro=salvar");
    expect(inserted("referrals")).toEqual([]);
  });
});
