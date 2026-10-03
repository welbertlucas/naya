// Foto de perfil do cliente: só pergunta ao canal de novo depois de 7 dias; falha do canal nunca derruba nada.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { photoDue, refreshContactPhoto } = await import("@/lib/contact-photo");
import { parseTelegram } from "@/lib/channels/telegram";

const now = new Date("2026-10-10T12:00:00Z");
describe("photoDue", () => {
  it("nunca checou: está na hora", () => expect(photoDue(null, now)).toBe(true));
  it("checou há 6 dias: ainda não", () => expect(photoDue("2026-10-04T12:00:01Z", now)).toBe(false));
  it("checou há 7 dias: está na hora", () => expect(photoDue("2026-10-03T12:00:00Z", now)).toBe(true));
  it("data inválida: tenta de novo", () => expect(photoDue("lixo", now)).toBe(true));
});

function fakeDb(checked: string | null) {
  const updates: Record<string, unknown>[] = [], uploads: string[] = [];
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { photo_checked_at: checked } }) }) }) }),
      update: (p: Record<string, unknown>) => { updates.push(p); return { eq: () => ({ eq: async () => ({}) }) }; },
    }),
    storage: { from: () => ({ upload: async (path: string) => { uploads.push(path); return { error: null }; } }) },
  };
  return { db: db as never, updates, uploads };
}
const adapter = (photo: unknown) => ({ profilePhoto: async () => { if (photo === "erro") throw new Error("rede"); return photo; } }) as never;

describe("refreshContactPhoto", () => {
  it("com foto nova: guarda em <empresa>/<contato>.jpg e marca a checagem", async () => {
    const t = fakeDb(null);
    await refreshContactPhoto(t.db, "emp", "ct", adapter({ data: new Uint8Array([1, 2, 3]), mime: "image/jpeg" }), { token: "t", account: null }, "42");
    expect(t.uploads).toEqual(["emp/ct.jpg"]);
    expect(t.updates[0]).toMatchObject({ photo_path: "emp/ct.jpg" });
    expect(t.updates[0]).toHaveProperty("photo_checked_at");
  });
  it("sem foto no canal: só marca a checagem, não grava foto", async () => {
    const t = fakeDb(null);
    await refreshContactPhoto(t.db, "emp", "ct", adapter(null), { token: "t", account: null }, "42");
    expect(t.uploads).toEqual([]);
    expect(t.updates[0]).not.toHaveProperty("photo_path");
    expect(t.updates[0]).toHaveProperty("photo_checked_at");
  });
  it("canal falha: não lança e marca a checagem", async () => {
    const t = fakeDb(null);
    await expect(refreshContactPhoto(t.db, "emp", "ct", adapter("erro"), { token: "t", account: null }, "42")).resolves.toBeUndefined();
    expect(t.updates).toHaveLength(1);
  });
  it("checado há pouco: não pergunta ao canal", async () => {
    const t = fakeDb(new Date().toISOString());
    await refreshContactPhoto(t.db, "emp", "ct", adapter({ data: new Uint8Array([1]), mime: "image/jpeg" }), { token: "t", account: null }, "42");
    expect(t.uploads).toEqual([]); expect(t.updates).toEqual([]);
  });
  it("foto maior que 1 MB: ignora", async () => {
    const t = fakeDb(null);
    await refreshContactPhoto(t.db, "emp", "ct", adapter({ data: new Uint8Array(1048577), mime: "image/jpeg" }), { token: "t", account: null }, "42");
    expect(t.uploads).toEqual([]);
  });
});
it("o parse do Telegram continua igual (a foto não muda o formato de entrada)", () => {
  expect(parseTelegram({ message: { message_id: 1, chat: { id: 7, type: "private" }, from: { id: 7, first_name: "Ana" }, text: "oi" } })?.from).toEqual({ id: "7", name: "Ana" });
});
