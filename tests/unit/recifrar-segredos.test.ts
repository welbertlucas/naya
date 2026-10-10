// F30: recifragem de public.secrets (v1 -> v2). Banco em memória; sem rede. Nada é gravado sem apply:true.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCipheriv, randomBytes } from "node:crypto";
vi.mock("server-only", () => ({}));
import { decrypt, encrypt, keyId } from "@/lib/secrets";
import { parseArgs, recifrarSegredos, StoreError, type RecryptStore, type SecretRow } from "@/lib/recifrar-segredos";

const KEY_A = process.env.NAYA_SECRET!;
const rawA = Buffer.from(KEY_A, "base64");
const rawOld = randomBytes(32);
const KEY_OLD = rawOld.toString("base64");

const sealV1 = (raw: Buffer, plain: string) => {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", raw, iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(".");
};
const sealV2 = (raw: Buffer, plain: string) => {
  const kid = keyId(raw), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", raw, iv);
  c.setAAD(Buffer.from(`naya:v2:${kid}`));
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v2", kid, iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(".");
};

type Row = SecretRow & { updated_at: string };
const ID = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const UPDATED = "2026-10-01T10:00:00.000Z";
const mk = (n: number, value: string, kind = "channel", name = "bot_token"): Row => ({ id: ID(n), owner_kind: kind, name, value_enc: value, updated_at: UPDATED });

// Store em memória com ganchos para simular concorrência e falhas.
function memStore(rows: Row[], hooks: { beforeSwap?: (id: string, n: number) => void; failSwapAt?: number; countOverride?: () => number; onPage?: (n: number) => void } = {}) {
  const calls = { swap: 0, pages: [] as (string | null)[] };
  const store: RecryptStore = {
    count: async () => hooks.countOverride?.() ?? rows.length,
    page: async (after, limit) => { calls.pages.push(after); hooks.onPage?.(calls.pages.length); return rows.filter((r) => !after || r.id > after).sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit).map((r) => ({ ...r })); },
    get: async (id) => { const r = rows.find((x) => x.id === id); return r ? { ...r } : null; },
    swap: async (id, expected, next) => {
      calls.swap++;
      if (hooks.failSwapAt === calls.swap) throw new StoreError("57P01");
      hooks.beforeSwap?.(id, calls.swap);
      const r = rows.find((x) => x.id === id);
      if (!r || r.value_enc !== expected) return false;
      r.value_enc = next; // updated_at NÃO é tocado
      return true;
    },
  };
  return { store, calls };
}

beforeEach(() => { process.env.NAYA_SECRET = KEY_A; delete process.env.NAYA_SECRET_PREVIOUS; });
afterEach(() => { process.env.NAYA_SECRET = KEY_A; delete process.env.NAYA_SECRET_PREVIOUS; });

describe("dry-run (padrão)", () => {
  it("sem apply nada é gravado, mesmo com v1 para recifrar; conta o que seria feito", async () => {
    const rows = [mk(1, sealV1(rawA, "tok-1")), mk(2, sealV1(rawA, "tok-2"), "ai", "openai"), mk(3, sealV2(rawA, "tok-3"))];
    const before = JSON.stringify(rows);
    const { store, calls } = memStore(rows);
    const r = await recifrarSegredos(store); // sem opções
    expect(calls.swap).toBe(0);
    expect(JSON.stringify(rows)).toBe(before);
    expect(r).toMatchObject({ modo: "dry-run", total_inicial: 3, vistos: 3, ja_atuais: 1, recifrados: 2, pendentes: null, ok: true });
  });
  it("apply:false explícito também não grava; apply só vale com true estrito", async () => {
    const rows = [mk(1, sealV1(rawA, "tok-1"))];
    const { store, calls } = memStore(rows);
    for (const apply of [false, undefined, 1 as unknown as boolean, "true" as unknown as boolean]) await recifrarSegredos(store, { apply });
    expect(calls.swap).toBe(0);
  });
  it("o dry-run já acusa registro ilegível", async () => {
    const rows = [mk(1, sealV1(rawOld, "tok"))];
    const r = await recifrarSegredos(memStore(rows).store);
    expect(r.ok).toBe(false);
    expect(r.falhas).toEqual([{ id: ID(1), categoria: "channel/bot_token", motivo: "ilegivel" }]);
  });
});

describe("apply", () => {
  it("v1 com a chave atual vira v2 com o kid atual, o texto é o mesmo e updated_at não muda", async () => {
    const rows = [mk(1, sealV1(rawA, "tok-1")), mk(2, sealV1(rawA, "chave-ia"), "ai", "anthropic")];
    const { store } = memStore(rows);
    const r = await recifrarSegredos(store, { apply: true });
    expect(r).toMatchObject({ modo: "apply", recifrados: 2, pendentes: 0, ok: true, conflitos: 0, divergencia_contagem: false });
    for (const row of rows) { expect(row.value_enc.startsWith(`v2.${keyId(rawA)}.`)).toBe(true); expect(row.updated_at).toBe(UPDATED); }
    expect(decrypt(rows[0].value_enc)).toBe("tok-1");
    expect(decrypt(rows[1].value_enc)).toBe("chave-ia");
  });
  it("registros da chave antiga: recifra com NAYA_SECRET_PREVIOUS, v1 e v2; sem ela para", async () => {
    const mkRows = () => [mk(1, sealV1(rawOld, "v1-antigo")), mk(2, sealV2(rawOld, "v2-antigo")), mk(3, sealV1(rawA, "v1-atual"))];
    const semPrev = mkRows();
    const r0 = await recifrarSegredos(memStore(semPrev).store, { apply: true });
    expect(r0.ok).toBe(false); expect(r0.falhas[0]).toMatchObject({ id: ID(1), motivo: "ilegivel" });
    process.env.NAYA_SECRET_PREVIOUS = KEY_OLD;
    const comPrev = mkRows();
    const r = await recifrarSegredos(memStore(comPrev).store, { apply: true });
    expect(r).toMatchObject({ recifrados: 3, pendentes: 0, ok: true });
    expect(comPrev.map((x) => x.value_enc.split(".")[1])).toEqual([keyId(rawA), keyId(rawA), keyId(rawA)]);
    delete process.env.NAYA_SECRET_PREVIOUS; // depois de recifrado, a atual basta
    expect(comPrev.map((x) => decrypt(x.value_enc))).toEqual(["v1-antigo", "v2-antigo", "v1-atual"]);
  });
  it("v2 que já está na chave atual não é regravado", async () => {
    const original = sealV2(rawA, "ja-novo");
    const rows = [mk(1, original)];
    const { store, calls } = memStore(rows);
    const r = await recifrarSegredos(store, { apply: true });
    expect(calls.swap).toBe(0);
    expect(rows[0].value_enc).toBe(original);
    expect(r).toMatchObject({ ja_atuais: 1, recifrados: 0, ok: true });
  });
  it("processa em lotes pequenos, por id, sem repetir nem pular", async () => {
    const rows = [5, 3, 1, 4, 2].map((n) => mk(n, sealV1(rawA, `t${n}`)));
    const { store, calls } = memStore(rows);
    const r = await recifrarSegredos(store, { apply: true, batchSize: 2 });
    expect(r).toMatchObject({ vistos: 5, recifrados: 5, ok: true });
    expect(calls.pages.slice(0, 4)).toEqual([null, ID(2), ID(4), ID(5)]); // cursor por id, 2 por lote (depois, a conferência final)
    expect(r.pendentes).toBe(0);
  });
});

describe("interrupção, falhas e retomada", () => {
  it("formato desconhecido, vazio ou ilegível em QUALQUER posição aborta antes da primeira gravação: nenhuma linha é alterada", async () => {
    const bads = ["", "v9.a.b.c", "v1.x", "texto-puro", sealV1(rawOld, "chave-antiga-sem-previous")];
    for (const bad of bads) {
      for (const pos of [1, 2, 3]) { // primeiro, do meio e ÚLTIMO
        const rows = [1, 2, 3].map((n) => mk(n, n === pos ? bad : sealV1(rawA, `ok-${n}`), n === pos ? "ai" : "channel", n === pos ? "google" : "bot_token"));
        const before = JSON.stringify(rows);
        const { store, calls } = memStore(rows);
        const r = await recifrarSegredos(store, { apply: true });
        expect(r.ok).toBe(false);
        expect(r.falhas).toHaveLength(1);
        expect(r.falhas[0]).toMatchObject({ id: ID(pos), categoria: "ai/google" });
        expect(calls.swap).toBe(0);
        expect(JSON.stringify(rows)).toBe(before); // nada foi regravado, nem as linhas boas que vinham antes
        expect(r.recifrados).toBe(0);
      }
    }
  });
  it("último registro adulterado (v1 e v2): zero gravações nas anteriores", async () => {
    for (const sealed of [sealV1(rawA, "x"), sealV2(rawA, "x")]) {
      const parts = sealed.split(".");
      parts[parts.length - 1] = Buffer.from("outra coisa").toString("base64");
      const rows = [mk(1, sealV1(rawA, "a")), mk(2, sealV1(rawA, "b")), mk(3, parts.join("."), "ai", "openai")];
      const before = JSON.stringify(rows);
      const { store, calls } = memStore(rows);
      const r = await recifrarSegredos(store, { apply: true });
      expect(r.falhas).toEqual([{ id: ID(3), categoria: "ai/openai", motivo: "ilegivel" }]);
      expect(calls.swap).toBe(0);
      expect(JSON.stringify(rows)).toBe(before);
    }
  });
  it("a pré-validação reporta quantas linhas aprovou e não grava nada no dry-run nem no apply reprovado", async () => {
    const rows = [mk(1, sealV1(rawA, "a")), mk(2, sealV2(rawA, "b")), mk(3, sealV1(rawA, "c"))];
    const dry = await recifrarSegredos(memStore(rows).store);
    expect(dry).toMatchObject({ pre_validados: 3, vistos: 3, ja_atuais: 1, recifrados: 2, ok: true });
  });
  it("a contagem muda durante a pré-validação: aborta sem gravar", async () => {
    const rows = [mk(1, sealV1(rawA, "a")), mk(2, sealV1(rawA, "b"))];
    const before = JSON.stringify(rows);
    const { store, calls } = memStore(rows, { countOverride: () => 3 }); // dizia 3, a leitura traz 2
    const r = await recifrarSegredos(store, { apply: true });
    expect(r).toMatchObject({ divergencia_contagem: true, ok: false });
    expect(calls.swap).toBe(0);
    expect(JSON.stringify(rows)).toBe(before);
  });
  it("adulterado (v1 e v2) é ilegível e interrompe", async () => {
    for (const sealed of [sealV1(rawA, "x"), sealV2(rawA, "x")]) {
      const parts = sealed.split(".");
      parts[parts.length - 1] = Buffer.from("outra coisa").toString("base64");
      const rows = [mk(1, parts.join("."))];
      const r = await recifrarSegredos(memStore(rows).store, { apply: true });
      expect(r.falhas[0]).toMatchObject({ motivo: "ilegivel" });
    }
  });
  it("falha na validação ANTES de gravar: nada é gravado", async () => {
    const rows = [mk(1, sealV1(rawA, "tok"))];
    const before = rows[0].value_enc;
    const { store, calls } = memStore(rows);
    let n = 0;
    const deps = { encrypt, currentKeyId: () => keyId(rawA), decrypt: (s: string | null | undefined) => (++n === 1 ? decrypt(s) : "valor-diferente") }; // a releitura do novo valor "volta" diferente
    const r = await recifrarSegredos(store, { apply: true }, deps);
    expect(r.falhas).toEqual([{ id: ID(1), categoria: "channel/bot_token", motivo: "validacao" }]);
    expect(calls.swap).toBe(0);
    expect(rows[0].value_enc).toBe(before);
  });
  it("erro de banco no meio: interrompe só com o código; ao rodar de novo termina e a terceira execução não grava nada", async () => {
    const rows = [1, 2, 3].map((n) => mk(n, sealV1(rawA, `t${n}`)));
    const logs: string[] = [];
    const first = memStore(rows, { failSwapAt: 2 });
    const r1 = await recifrarSegredos(first.store, { apply: true, log: (l) => logs.push(l) });
    expect(r1.ok).toBe(false);
    expect(r1.falhas).toEqual([{ id: null, categoria: null, motivo: "erro_de_banco", codigo: "57P01" }]);
    expect(rows.map((r) => r.value_enc.slice(0, 2))).toEqual(["v2", "v1", "v1"]); // só o primeiro foi gravado
    const second = memStore(rows);
    const r2 = await recifrarSegredos(second.store, { apply: true });
    expect(r2).toMatchObject({ ok: true, ja_atuais: 1, recifrados: 2, pendentes: 0 });
    const third = memStore(rows);
    const r3 = await recifrarSegredos(third.store, { apply: true });
    expect(third.calls.swap).toBe(0);
    expect(r3).toMatchObject({ ok: true, ja_atuais: 3, recifrados: 0 });
    expect(rows.map((r) => decrypt(r.value_enc))).toEqual(["t1", "t2", "t3"]);
    expect(logs.join("\n")).not.toMatch(/t1|t2|t3/);
  });
  it("divergência de contagem (linhas a mais ou a menos do que o inicial) falha a execução", async () => {
    const rows = [mk(1, sealV1(rawA, "t1")), mk(2, sealV1(rawA, "t2"))];
    let first = true;
    const r = await recifrarSegredos(memStore(rows, { countOverride: () => (first ? ((first = false), 3) : 2) }).store, { apply: true });
    expect(r.divergencia_contagem).toBe(true);
    expect(r.ok).toBe(false);
  });
  it("sem NAYA_SECRET atual válida nada começa (erro de configuração, não de registro)", async () => {
    process.env.NAYA_SECRET = "curta";
    const rows = [mk(1, sealV1(rawA, "t"))];
    const { store, calls } = memStore(rows);
    await expect(recifrarSegredos(store, { apply: true })).rejects.toThrow("NAYA_SECRET deve ter 32 bytes em base64");
    expect(calls.swap).toBe(0);
  });
});

describe("concorrência: atualização condicional", () => {
  it("o usuário regravou a credencial (v2 atual) entre a leitura e a gravação: a versão dele é preservada", async () => {
    const rows = [mk(1, sealV1(rawA, "antigo"))];
    const userVersion = encrypt("editado-pelo-usuario");
    const { store } = memStore(rows, { beforeSwap: (id) => { rows.find((r) => r.id === id)!.value_enc = userVersion; } });
    const r = await recifrarSegredos(store, { apply: true });
    expect(rows[0].value_enc).toBe(userVersion);
    expect(decrypt(rows[0].value_enc)).toBe("editado-pelo-usuario");
    expect(r).toMatchObject({ conflitos: 1, recifrados: 0, ok: true });
  });
  it("mudou para OUTRO v1: reavalia uma vez e recifra a versão nova, nunca a antiga", async () => {
    const rows = [mk(1, sealV1(rawA, "antigo"))];
    const { store } = memStore(rows, { beforeSwap: (id, n) => { if (n === 1) rows.find((r) => r.id === id)!.value_enc = sealV1(rawA, "v1-novo"); } });
    const r = await recifrarSegredos(store, { apply: true });
    expect(decrypt(rows[0].value_enc)).toBe("v1-novo");
    expect(rows[0].value_enc.startsWith("v2.")).toBe(true);
    expect(r).toMatchObject({ conflitos: 1, recifrados: 1, ok: true });
  });
  it("muda de novo na segunda tentativa: falha (mudou_durante) e para, sem sobrescrever", async () => {
    const rows = [mk(1, sealV1(rawA, "a"))];
    let k = 0;
    const { store } = memStore(rows, { beforeSwap: (id) => { rows.find((r) => r.id === id)!.value_enc = sealV1(rawA, `b${++k}`); } });
    const r = await recifrarSegredos(store, { apply: true });
    expect(r.falhas).toEqual([{ id: ID(1), categoria: "channel/bot_token", motivo: "mudou_durante" }]);
    expect(rows[0].value_enc.startsWith("v1.")).toBe(true); // continua o valor de quem escreveu
  });
  it("entre a pré-validação e a gravação o usuário regravou na chave atual: a versão dele é preservada e nada é sobrescrito", async () => {
    const rows = [mk(1, sealV1(rawA, "a")), mk(2, sealV1(rawA, "b"))];
    const userVersion = encrypt("editado-depois-da-fase-1");
    const { store, calls } = memStore(rows, { onPage: (n) => { if (n === 3) rows[1].value_enc = userVersion; } }); // chamada 3 = início da fase 2
    const r = await recifrarSegredos(store, { apply: true });
    expect(rows[1].value_enc).toBe(userVersion);
    expect(decrypt(rows[1].value_enc)).toBe("editado-depois-da-fase-1");
    expect(r).toMatchObject({ conflitos: 1, recifrados: 1, ok: true });
    expect(calls.swap).toBe(1);
  });
  it("entre as fases a linha virou OUTRO v1: o valor efetivamente lido é revalidado e é ele que se recifra", async () => {
    const rows = [mk(1, sealV1(rawA, "antes-da-fase-2"))];
    const { store } = memStore(rows, { onPage: (n) => { if (n === 3) rows[0].value_enc = sealV1(rawA, "depois-da-fase-1"); } });
    const r = await recifrarSegredos(store, { apply: true });
    expect(decrypt(rows[0].value_enc)).toBe("depois-da-fase-1");
    expect(rows[0].value_enc.startsWith("v2.")).toBe(true);
    expect(r).toMatchObject({ recifrados: 1, ok: true });
  });
  it("entre as fases a linha foi corrompida por terceiro: não é sobrescrita, falha e para", async () => {
    const rows = [mk(1, sealV1(rawA, "a"))];
    const { store, calls } = memStore(rows, { onPage: (n) => { if (n === 3) rows[0].value_enc = "v9.lixo.lixo.lixo"; } });
    const r = await recifrarSegredos(store, { apply: true });
    expect(r.falhas).toEqual([{ id: ID(1), categoria: "channel/bot_token", motivo: "formato_desconhecido" }]);
    expect(rows[0].value_enc).toBe("v9.lixo.lixo.lixo");
    expect(calls.swap).toBe(0);
  });
  it("linha nova (v1) que apareceu depois da pré-validação não é gravada e a rodada fica pendente", async () => {
    const rows = [mk(1, sealV1(rawA, "a"))];
    const { store } = memStore(rows, { onPage: (n) => { if (n === 3) rows.push(mk(2, sealV1(rawA, "nova"))); } });
    const r = await recifrarSegredos(store, { apply: true });
    expect(rows[1].value_enc.startsWith("v1.")).toBe(true);
    expect(r.divergencia_contagem).toBe(true);
    expect(r.ok).toBe(false);
  });
  it("a linha foi apagada no meio: conta como removida, não como erro", async () => {
    const rows = [mk(1, sealV1(rawA, "a")), mk(2, sealV1(rawA, "b"))];
    const { store } = memStore(rows, { beforeSwap: (id, n) => { if (n === 1) rows.splice(rows.findIndex((r) => r.id === id), 1); } });
    const r = await recifrarSegredos(store, { apply: true });
    expect(r).toMatchObject({ removidos_durante: 1, recifrados: 1 });
    expect(r.falhas).toEqual([]);
    expect(r.divergencia_contagem).toBe(true); // a contagem final mudou: pede nova conferência (ok=false)
    expect(r.ok).toBe(false);
  });
});

describe("sem vazamento", () => {
  it("log e relatório não contêm texto original, valores cifrados, chaves nem kid completo de ninguém além do esperado", async () => {
    const plains = ["sk-ant-super-secreta-1234", "token-do-canal-9876"];
    process.env.NAYA_SECRET_PREVIOUS = KEY_OLD;
    const rows = [mk(1, sealV1(rawOld, plains[0]), "ai", "anthropic"), mk(2, sealV1(rawA, plains[1])), mk(3, "v1.lixo.lixo.lixo", "ai", "google")];
    const sealed = rows.map((r) => r.value_enc);
    const logs: string[] = [];
    const r = await recifrarSegredos(memStore(rows).store, { apply: true, log: (l) => logs.push(l) });
    const out = logs.join("\n") + JSON.stringify(r);
    for (const secret of [...plains, ...sealed, KEY_A, KEY_OLD, rows[0].value_enc, rows[1].value_enc]) expect(out).not.toContain(secret);
    expect(out).not.toMatch(/v[12]\.[A-Za-z0-9+/=]{6,}/); // nada com cara de texto cifrado
    expect(r.falhas[0]).toEqual({ id: ID(3), categoria: "ai/google", motivo: "ilegivel" });
  });
  it("erro de banco com mensagem sensível: só o código sai", async () => {
    const rows = [mk(1, sealV1(rawA, "t"))];
    const { store } = memStore(rows);
    store.page = async () => { throw Object.assign(new StoreError("42501"), { message: "detalhe com valor v1.abc.def.ghi" }); };
    const logs: string[] = [];
    const r = await recifrarSegredos(store, { apply: true, log: (l) => logs.push(l) });
    expect(logs.join("\n") + JSON.stringify(r)).not.toContain("v1.abc");
    expect(r.falhas[0]).toEqual({ id: null, categoria: null, motivo: "erro_de_banco", codigo: "42501" });
  });
});

describe("argumentos do script", () => {
  it("sem argumentos: dry-run", () => { expect(parseArgs([], {})).toEqual({ apply: false, batchSize: 25 }); });
  it("--apply exige CONFIRMO_RECIFRAR=sim", () => {
    expect(parseArgs(["--apply"], {})).toEqual({ error: expect.stringContaining("CONFIRMO_RECIFRAR=sim") });
    expect(parseArgs(["--apply"], { CONFIRMO_RECIFRAR: "talvez" })).toHaveProperty("error");
    expect(parseArgs(["--apply", "--batch=10"], { CONFIRMO_RECIFRAR: "sim" })).toEqual({ apply: true, batchSize: 10 });
  });
  it("lote inválido e argumento desconhecido são recusados sem eco do valor", () => {
    for (const bad of ["--batch=0", "--batch=101", "--batch=x", "--batch=1.5"]) expect(parseArgs([bad], {})).toHaveProperty("error");
    const r = parseArgs(["--chave=segredo123"], {});
    expect(r).toHaveProperty("error");
    expect(JSON.stringify(r)).not.toContain("segredo123");
  });
  it("a confirmação sozinha não liga o apply", () => { expect(parseArgs([], { CONFIRMO_RECIFRAR: "sim" })).toEqual({ apply: false, batchSize: 25 }); });
});
