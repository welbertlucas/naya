// Batimento do worker com o 401 transitório (JWT no futuro): repete uma vez e nunca interrompe o worker.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Reply = { error: { message: string } | null } | "throw";
let replies: Reply[] = [];
let calls: string[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const next = async (op: string) => {
        calls.push(op);
        const r = replies[Math.min(calls.length, replies.length) - 1] ?? { error: null };
        if (r === "throw") throw new Error("rede caiu");
        return r;
      };
      return { upsert: () => next("início"), update: () => ({ eq: () => next("fim") }) };
    },
  }),
}));

const { heartbeatStart, heartbeatFinish } = await import("@/lib/worker-heartbeat");
const FUTURE = { error: { message: "JWT issued at future" } };

describe("heartbeat: JWT no futuro", () => {
  beforeEach(() => { vi.useFakeTimers(); calls = []; replies = []; vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("sucesso na primeira: uma gravação, sem aviso", async () => {
    await heartbeatStart();
    expect(calls).toEqual(["início"]);
    expect(console.error).not.toHaveBeenCalled();
  });
  it("início: falha transitória seguida de sucesso grava na segunda e não registra erro", async () => {
    replies = [FUTURE, { error: null }];
    const p = heartbeatStart();
    await vi.advanceTimersByTimeAsync(500);
    await p;
    expect(calls).toEqual(["início", "início"]);
    expect(console.error).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
  it("fim: também repete uma vez", async () => {
    replies = [FUTURE, { error: null }];
    const p = heartbeatFinish({ n: 1 }, null);
    await vi.advanceTimersByTimeAsync(500);
    await p;
    expect(calls).toEqual(["fim", "fim"]);
  });
  it("falha persistente: uma repetição, registra o erro final com contexto e NÃO lança (o worker segue)", async () => {
    replies = [FUTURE];
    const p = heartbeatStart();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(p).resolves.toBeUndefined();
    expect(calls).toHaveLength(2);
    expect(console.error).toHaveBeenCalledWith("worker-heartbeat: falha ao gravar (início): JWT issued at future");
  });
  it("erro permanente: não repete, registra e não lança", async () => {
    replies = [{ error: { message: "Invalid API key" } }];
    await expect(heartbeatStart()).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(console.error).toHaveBeenCalledWith("worker-heartbeat: falha ao gravar (início): Invalid API key");
  });
  it("exceção de rede: não repete e não lança", async () => {
    replies = ["throw"];
    await expect(heartbeatFinish(null, "x")).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
  });
});
