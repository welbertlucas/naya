// F16: o servidor registra, ao iniciar, o estado do modo de teste (instrumentation.ts). O log só pode ter os estados permitidos e nunca valores sensíveis.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { register } from "@/instrumentation";
import { resetTestModeLog, testModeFromEnv } from "@/lib/test-mode";

const ALLOWED = /^modo teste: (ligado|desligado) \(ambiente: (production|outro)\)$/;
// Valores que NUNCA podem aparecer no log.
const SECRETS = {
  TEST_MODE_EMAIL: "segredo.dono@exemplo-privado.com",
  TEST_MODE_WHATSAPP: "5511999990000",
  TEST_MODE_TELEGRAM_CHAT: "-1009876543210",
  TEST_MODE_DIRECT_CLIENT_IDS: "0dd8437c-abfd-42b4-8fd8-e00ee124c088",
  SUPABASE_SECRET_KEY: "sb_secret_naoVazar123",
  NAYA_SECRET: "naya-segredo-naoVazar",
  VERCEL_TOKEN: "vercel-token-naoVazar",
};

let info: ReturnType<typeof vi.spyOn>;
let other: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  resetTestModeLog();
  for (const k of ["VERCEL_ENV", "TEST_MODE_EMAIL", "TEST_MODE_WHATSAPP", "TEST_MODE_TELEGRAM_CHAT", "TEST_MODE_DIRECT_CLIENT_IDS", "NEXT_RUNTIME"]) vi.stubEnv(k, "");
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  other = (["log", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); resetTestModeLog(); });

const logged = () => (info.mock.calls as unknown[][]).map((c) => c);

describe("instrumentation.register: uma linha com o estado do modo de teste ao iniciar", () => {
  it("produção com TEST_MODE_EMAIL: 'ligado (ambiente: production)'", async () => {
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("TEST_MODE_EMAIL", SECRETS.TEST_MODE_EMAIL);
    await register();
    expect(logged()).toEqual([["modo teste: ligado (ambiente: production)"]]);
  });
  it("produção sem nenhuma TEST_MODE_EMAIL/TEST_MODE_WHATSAPP: 'desligado (ambiente: production)'", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    await register();
    expect(logged()).toEqual([["modo teste: desligado (ambiente: production)"]]);
  });
  it("produção só com TEST_MODE_WHATSAPP, e só com variáveis que não ligam o modo (Telegram, DIRECT_CLIENT_IDS): estados corretos", async () => {
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("TEST_MODE_WHATSAPP", SECRETS.TEST_MODE_WHATSAPP);
    await register();
    expect(logged()[0][0]).toBe("modo teste: ligado (ambiente: production)");
    resetTestModeLog(); info.mockClear();
    vi.stubEnv("TEST_MODE_WHATSAPP", ""); vi.stubEnv("TEST_MODE_TELEGRAM_CHAT", SECRETS.TEST_MODE_TELEGRAM_CHAT); vi.stubEnv("TEST_MODE_DIRECT_CLIENT_IDS", SECRETS.TEST_MODE_DIRECT_CLIENT_IDS);
    await register();
    expect(logged()[0][0]).toBe("modo teste: desligado (ambiente: production)"); // Telegram e DIRECT_CLIENT_IDS não ligam o modo (regra de test-mode.ts)
  });
  it.each([["preview"], ["development"], [""]])("VERCEL_ENV=%j (não é production, inclusive ausente): 'ligado (ambiente: outro)'", async (env) => {
    vi.stubEnv("VERCEL_ENV", env);
    await register();
    expect(logged()).toEqual([["modo teste: ligado (ambiente: outro)"]]);
  });
});

describe("o log só tem os estados permitidos e nunca expõe valores", () => {
  const cenarios: [string, Record<string, string>][] = [
    ["produção com tudo configurado", { VERCEL_ENV: "production", ...SECRETS }],
    ["produção sem variáveis de teste", { VERCEL_ENV: "production", SUPABASE_SECRET_KEY: SECRETS.SUPABASE_SECRET_KEY, NAYA_SECRET: SECRETS.NAYA_SECRET, VERCEL_TOKEN: SECRETS.VERCEL_TOKEN }],
    ["preview com tudo configurado", { VERCEL_ENV: "preview", ...SECRETS }],
    ["VERCEL_ENV com valor inesperado", { VERCEL_ENV: "valor-inesperado-naoVazar", ...SECRETS }],
  ];
  it.each(cenarios)("%s", async (_n, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    await register();
    expect(info).toHaveBeenCalledTimes(1);
    const args = logged()[0];
    expect(args).toHaveLength(1); // um só argumento: nada de objeto ao lado
    expect(typeof args[0]).toBe("string");
    expect(args[0]).toMatch(ALLOWED);
    const text = JSON.stringify(logged());
    for (const v of [...Object.values(SECRETS), "valor-inesperado-naoVazar"]) expect(text).not.toContain(v);
    for (const o of other) expect(o).not.toHaveBeenCalled(); // nenhum outro canal de log
  });
});

describe("não muda nada além do log", () => {
  it("a decisão do modo de teste é a mesma com e sem o register (mesmo ambiente)", async () => {
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("TEST_MODE_EMAIL", SECRETS.TEST_MODE_EMAIL);
    const antes = testModeFromEnv({ ...process.env });
    await register();
    const depois = testModeFromEnv({ ...process.env });
    expect(depois).toEqual(antes);
    expect(depois).toEqual({ email: SECRETS.TEST_MODE_EMAIL, whatsapp: null });
    vi.stubEnv("TEST_MODE_EMAIL", "");
    expect(testModeFromEnv({ ...process.env })).toBeNull();
  });
  it("só roda no runtime do Node: no edge (ou sem runtime) não registra nada", async () => {
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("TEST_MODE_EMAIL", SECRETS.TEST_MODE_EMAIL);
    for (const rt of ["edge", ""]) { vi.stubEnv("NEXT_RUNTIME", rt); await register(); }
    expect(info).not.toHaveBeenCalled();
  });
  it("uma instância registra uma vez: register repetido não duplica a linha", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    await register(); await register();
    expect(info).toHaveBeenCalledTimes(1);
  });
  it("falha do console nunca derruba a inicialização", async () => {
    info.mockImplementation(() => { throw new Error("console quebrado"); });
    await expect(register()).resolves.toBeUndefined();
  });
  it("o arquivo só lê NEXT_RUNTIME e só importa o modo de teste (nenhum outro dado do ambiente)", () => {
    const src = readFileSync(join(process.cwd(), "src/instrumentation.ts"), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    expect(src.match(/process\.env\.[A-Z_]+/g)).toEqual(["process.env.NEXT_RUNTIME"]);
    expect(src).not.toMatch(/process\.env(?!\.NEXT_RUNTIME)\b|JSON\.stringify|console\.(log|warn|error)/);
    expect(src.match(/import\(["'][^"']+["']\)/g)).toEqual(['import("@/lib/test-mode")']);
  });
});
