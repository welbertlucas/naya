// Telegram encerrado (decisão do dono, 08/10/2026): sem adaptador, sem conexão, sem envio. O histórico continua consultável (só leitura).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const CID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const h = vi.hoisted(() => ({ conv: { id: "cv", channel_id: "ch-tg", status: "ia" } as Record<string, unknown>, channels: {} as Record<string, string>, inserts: [] as string[], delivered: 0, downloads: 0 }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/data", () => ({
  getUser: async () => ({ id: "u1", user_metadata: {} }), getClientBySlug: async () => ({ id: CID, slug: "empresa", name: "Empresa", demo: false }),
  hasPerm: async () => true, myPerms: async () => ["*"],
}));
vi.mock("@/lib/core", () => ({ deliverToChannel: async () => { h.delivered++; return { ok: true, externalId: "x" }; } }));
vi.mock("@/lib/learning", () => ({ learnFromStaff: async () => undefined }));
vi.mock("@/lib/translate", () => ({ translate: async () => null }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, insert: () => { h.inserts.push(t); return q; }, update: () => q,
        maybeSingle: async () => ({ data: t === "conversations" ? h.conv : t === "channels" ? { kind: h.channels[String(h.conv.channel_id)] } : null }),
        single: async () => ({ data: { id: 1 }, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok),
      };
      return q;
    },
    rpc: async (name: string) => ({ data: name === "has_perm" ? true : "Equipe" }),
    storage: { from: () => ({ download: async () => { h.downloads++; return { data: null }; } }) },
  }),
}));

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
beforeEach(() => { h.inserts = []; h.delivered = 0; h.downloads = 0; h.channels = { "ch-tg": "telegram", "ch-wa": "whatsapp" }; h.conv = { id: "cv", channel_id: "ch-tg", status: "ia" }; });

describe("Telegram: código operacional removido", () => {
  const root = process.cwd();
  it("sem adaptador, sem webhook e sem a rota de entrada", async () => {
    expect(existsSync(join(root, "src/lib/channels/telegram.ts"))).toBe(false);
    expect(existsSync(join(root, "src/app/api/webhooks/telegram"))).toBe(false);
    const { ADAPTERS } = await import("@/lib/channels/registry");
    expect(Object.keys(ADAPTERS).sort()).toEqual(["instagram", "whatsapp", "whatsapp_gateway"]);
  });
  it("não existe mais conectar nem desconectar Telegram, e a tela de Canais não oferece o canal", () => {
    const actions = readFileSync(join(root, "src/app/c/[slug]/configuracoes/actions.ts"), "utf8");
    expect(actions).not.toMatch(/connectTelegram|disconnectTelegram|channels\/telegram|telegramSetWebhook|BotFather/i);
    const page = readFileSync(join(root, "src/app/c/[slug]/configuracoes/canais/page.tsx"), "utf8");
    expect(page).not.toMatch(/telegram|botfather/i);
  });
  it("sem variável de ambiente, sem dependência npm e sem tipo operacional do Telegram", () => {
    expect(readFileSync(join(root, "package.json"), "utf8")).not.toMatch(/telegram|grammy|telegraf/i);
    expect(readFileSync(join(root, "src/lib/test-mode.ts"), "utf8")).not.toMatch(/TEST_MODE_TELEGRAM/);
  });
  it("máquinas e campanhas não aceitam Telegram", async () => {
    const { MACHINE_CHANNELS, STEP_CHANNELS } = await import("@/lib/maquinas-rules");
    expect([...MACHINE_CHANNELS]).toEqual(["whatsapp"]); expect([...STEP_CHANNELS]).toEqual(["whatsapp", "email"]);
    expect(readFileSync(join(root, "src/lib/campaign-audience.ts"), "utf8")).toMatch(/const CHANNELS = \["whatsapp", "instagram"\]/);
  });
});

describe("Telegram: canal legado, só leitura", () => {
  it("isLegacyChannel reconhece só o Telegram; o nome e a cor seguem para o histórico", async () => {
    const c = await import("@/lib/channels");
    expect(c.isLegacyChannel("telegram")).toBe(true);
    for (const k of ["whatsapp", "whatsapp_gateway", "instagram", "messenger", "site", "", null, undefined]) expect(c.isLegacyChannel(k as string)).toBe(false);
    expect(c.channelName("telegram")).toBe("Telegram");
  });
  it("a equipe NÃO consegue responder numa conversa do Telegram: nada é gravado nem enviado", async () => {
    const { replyAsStaff } = await import("@/app/c/[slug]/actions");
    await replyAsStaff("empresa", "cv", form({ body: "oi" }));
    expect(h.inserts).toEqual([]); expect(h.delivered).toBe(0);
  });
  it("controle: numa conversa do WhatsApp a resposta da equipe continua gravando e enviando", async () => {
    h.conv = { id: "cv", channel_id: "ch-wa", status: "ia" };
    const { replyAsStaff } = await import("@/app/c/[slug]/actions");
    await replyAsStaff("empresa", "cv", form({ body: "oi" }));
    expect(h.inserts).toContain("messages"); expect(h.delivered).toBe(1);
  });
  it("áudio da equipe no Telegram é recusado com o aviso de canal encerrado, sem gravar nem baixar nada", async () => {
    const { sendStaffAudio } = await import("@/app/c/[slug]/actions");
    const r = await sendStaffAudio("empresa", "cv", `${CID}/cv/a.webm`, 5);
    expect(r).toEqual({ ok: false, error: "Este canal foi encerrado: a conversa fica só para consulta e não é possível responder por ele." });
    expect(h.inserts).toEqual([]); expect(h.downloads).toBe(0); expect(h.delivered).toBe(0);
  });
  it("a tela da conversa troca o campo de resposta pelo aviso de canal encerrado", () => {
    const page = readFileSync(join(process.cwd(), "src/app/c/[slug]/conversas/page.tsx"), "utf8");
    expect(page).toContain("isLegacyChannel(conv.channels?.kind) && <p");
    expect(page).toMatch(/canReply && conv\.status !== "encerrada" && !isLegacyChannel\(conv\.channels\?\.kind\)/);
  });
});
