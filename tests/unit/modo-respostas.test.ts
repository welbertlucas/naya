import { describe, expect, it } from "vitest";
import { answerModeOf, cleanFallback, NEEDS_MAIN, parseAnswerMode, resolveAiMode, type AiModeInput } from "@/lib/ai-mode-rules";

const base: AiModeInput = {
  mode: null, submittedProvider: null, submittedReplyMode: null, fallback: [], keys: new Set(["google"]),
  current: { chat_provider: "sistema", reply_mode: "cerebro_primeiro" },
};
const run = (o: Partial<AiModeInput>) => resolveAiMode({ ...base, ...o });

describe("Os 3 modos viram os dois campos salvos", () => {
  it("Somente Cérebro: sempre sistema + cerebro_primeiro, mesmo com principal enviada", () => {
    expect(run({ mode: "somente_cerebro" })).toMatchObject({ ok: true, chat_provider: "sistema", reply_mode: "cerebro_primeiro" });
    expect(run({ mode: "somente_cerebro", submittedProvider: "google", submittedReplyMode: "ia_primeiro" })).toMatchObject({ chat_provider: "sistema", reply_mode: "cerebro_primeiro" });
  });
  it("Cérebro + IA: principal real + cerebro_primeiro", () => {
    expect(run({ mode: "cerebro_ia", submittedProvider: "google" })).toMatchObject({ ok: true, chat_provider: "google", reply_mode: "cerebro_primeiro" });
  });
  it("IA em todas: principal real + ia_primeiro", () => {
    expect(run({ mode: "ia_todas", submittedProvider: "google" })).toMatchObject({ ok: true, chat_provider: "google", reply_mode: "ia_primeiro" });
  });
});

describe("Estados que já existem", () => {
  it("aparecem no modo certo", () => {
    expect(answerModeOf("cerebro_primeiro", "sistema")).toBe("somente_cerebro");
    expect(answerModeOf("cerebro_primeiro", "google")).toBe("cerebro_ia");
    expect(answerModeOf("ia_primeiro", "google")).toBe("ia_todas");
    expect(answerModeOf(null, null)).toBe("somente_cerebro");
  });
  it("ia_primeiro + sistema (inválido) aparece como Somente Cérebro", () => {
    expect(answerModeOf("ia_primeiro", "sistema")).toBe("somente_cerebro");
  });
  it("ler o modo salvo e gravar o mesmo modo não muda nada", () => {
    for (const [reply, prov] of [["cerebro_primeiro", "sistema"], ["cerebro_primeiro", "google"], ["ia_primeiro", "google"]] as const) {
      const r = run({ mode: answerModeOf(reply, prov), submittedProvider: prov, current: { chat_provider: prov, reply_mode: reply } });
      expect(r).toMatchObject({ ok: true, chat_provider: prov, reply_mode: reply });
    }
  });
  it("lê só os modos conhecidos", () => {
    expect(parseAnswerMode("cerebro_ia")).toBe("cerebro_ia");
    expect(parseAnswerMode("ia_primeiro")).toBeNull();
    expect(parseAnswerMode(null)).toBeNull();
  });
});

describe("Bloqueio sem IA principal válida (no servidor)", () => {
  it("modos com IA sem principal escolhida", () => {
    expect(run({ mode: "cerebro_ia" })).toEqual({ ok: false, error: NEEDS_MAIN });
    expect(run({ mode: "ia_todas", submittedProvider: "sistema" })).toEqual({ ok: false, error: NEEDS_MAIN });
    expect(run({ mode: "ia_todas", submittedProvider: "inventada" })).toEqual({ ok: false, error: NEEDS_MAIN });
  });
  it("principal escolhida sem chave salva", () => {
    expect(run({ mode: "cerebro_ia", submittedProvider: "openai" })).toEqual({ ok: false, error: NEEDS_MAIN });
    expect(run({ mode: "ia_todas", submittedProvider: "google", keys: new Set() })).toEqual({ ok: false, error: NEEDS_MAIN });
  });
  it("chave colada no mesmo envio conta (o conjunto de chaves já a inclui)", () => {
    expect(run({ mode: "cerebro_ia", submittedProvider: "openai", keys: new Set(["openai"]) })).toMatchObject({ ok: true, chat_provider: "openai" });
  });
  it("chave removida no mesmo envio deixa de contar", () => {
    expect(run({ mode: "ia_todas", submittedProvider: "google", keys: new Set() }).ok).toBe(false);
  });
  it("nunca resulta em ia_primeiro + sistema", () => {
    for (const mode of ["somente_cerebro", "cerebro_ia", "ia_todas", null] as const) {
      for (const prov of [null, "sistema", "google", "x"]) {
        const r = run({ mode, submittedProvider: prov, submittedReplyMode: "ia_primeiro", keys: new Set(["google"]) });
        if (r.ok) expect(r.chat_provider === "sistema" && r.reply_mode === "ia_primeiro").toBe(false);
      }
    }
  });
});

describe("Plano B", () => {
  it("o principal não vira plano B; os outros ficam como foram marcados", () => {
    expect(cleanFallback("google", ["google", "openai", "anthropic"])).toEqual(["openai", "anthropic"]);
    expect(run({ mode: "cerebro_ia", submittedProvider: "google", fallback: ["google", "openai"], keys: new Set(["google", "openai"]) })).toMatchObject({ fallback: ["openai"] });
  });
  it("em Somente Cérebro o plano B é guardado (sem uso)", () => {
    expect(run({ mode: "somente_cerebro", fallback: ["openai", "google"] })).toMatchObject({ chat_provider: "sistema", fallback: ["openai", "google"] });
  });
  it("ignora nomes que não são IA", () => {
    expect(cleanFallback("google", ["sistema", "x", "openai"])).toEqual(["openai"]);
  });
});

describe("Envio antigo, sem o campo de modo (não destrutivo)", () => {
  it("mantém o que a página antiga mandou", () => {
    expect(run({ submittedProvider: "google", submittedReplyMode: "ia_primeiro" })).toMatchObject({ ok: true, chat_provider: "google", reply_mode: "ia_primeiro" });
    expect(run({ submittedProvider: "google", submittedReplyMode: "cerebro_primeiro" })).toMatchObject({ chat_provider: "google", reply_mode: "cerebro_primeiro" });
    expect(run({ submittedProvider: "sistema", submittedReplyMode: "cerebro_primeiro" })).toMatchObject({ chat_provider: "sistema" });
  });
  it("sem principal no envio, mantém a IA principal salva em vez de desligar", () => {
    expect(run({ current: { chat_provider: "google", reply_mode: "ia_primeiro" } })).toMatchObject({ ok: true, chat_provider: "google", reply_mode: "ia_primeiro" });
    expect(run({ current: { chat_provider: "google", reply_mode: "cerebro_primeiro" }, submittedReplyMode: "ia_primeiro" })).toMatchObject({ chat_provider: "google", reply_mode: "ia_primeiro" });
  });
  it("nunca grava ia_primeiro com sistema, nem corrige para pior", () => {
    expect(run({ submittedProvider: "sistema", submittedReplyMode: "ia_primeiro" })).toMatchObject({ chat_provider: "sistema", reply_mode: "cerebro_primeiro" });
    expect(run({ current: { chat_provider: "sistema", reply_mode: "ia_primeiro" } })).toMatchObject({ chat_provider: "sistema", reply_mode: "cerebro_primeiro" });
  });
  it("não bloqueia o envio antigo por falta de chave (comportamento de antes: salva e avisa)", () => {
    expect(run({ submittedProvider: "openai", keys: new Set() })).toMatchObject({ ok: true, chat_provider: "openai" });
  });
});
