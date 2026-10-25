// Onboarding Inteligente (F1), fatia 5: a revisão (src/lib/onboarding-review.ts), código puro. Regras: nada é aplicado sem aprovação; divergência exige escolha; dado pessoal e
// instrução para negar ser IA bloqueiam; item reforçado exige confirmação; valor fora do catálogo não conta como confirmado (D1).
import { describe, expect, it } from "vitest";
import { ACADEMIA } from "@/lib/brain-templates";
import { emptyState, setAnswer, setTriage, type Existing, type ProposalItem, buildBasicProposal } from "@/lib/onboarding-engine";
import { canonNumber, type Decision, evaluate, parseReview, PREVISTO_PREFIX, priceConflict, summarize } from "@/lib/onboarding-review";

const NOW = new Date("2026-10-24T12:00:00.000Z");
const DONO = { by: "u-dono", by_kind: "empresa" as const };
const T = ACADEMIA;
const dec = (extra: Partial<Decision> = {}): Decision => ({ action: "aprovar", decided_by: "u-dono", decided_at: NOW.toISOString(), ...extra });
const confirmado = { by: "u-dono", by_kind: "empresa" as const, at: NOW.toISOString() };
const item = (extra: Partial<ProposalItem> = {}): ProposalItem => ({
  id: "A02", key: "sobre", layer: "identity", label: "O que a academia oferece?", text: "Academia de bairro desde 2010.", origin: "declarada_responsavel", by: "u-dono", at: NOW.toISOString(),
  confirmation: "padrao", needs_confirmation: false, change: "novo", previsto: false, alerts: [], from: ["A02"], ...extra,
});
const reforcado = (extra: Partial<ProposalItem> = {}) => item({ id: "P06", key: "pagamento", layer: "operations", confirmation: "reforcada", needs_confirmation: true, text: "Pix e cartão.", ...extra });
const catalogo = [{ name: "Mensal", price: "99.90", promo_price: null }, { name: "Anual", price: 899, promo_price: "799.00" }];

describe("valores em reais e catálogo (D1)", () => {
  it("compara pelo valor: 99,90 = 99.90; 899 = 899,00; 1.299,00 = 1299; 99,00 ≠ 99,90", () => {
    expect(canonNumber("99,90")).toBe(canonNumber("99.90"));
    expect(canonNumber("899")).toBe(canonNumber("899,00"));
    expect(canonNumber("1.299,00")).toBe("1299");
    expect(canonNumber("1.299")).toBe("1299");
    expect(canonNumber("99,00")).not.toBe(canonNumber("99,90"));
  });
  it("sem catálogo com preço, não há conflito; com catálogo, só valores fora dele conflitam (preço e promoção valem)", () => {
    expect(priceConflict("Mensal R$ 120,00", [])).toEqual([]);
    expect(priceConflict("Mensal R$ 120,00", [{ name: "x", price: null, promo_price: null }])).toEqual([]);
    expect(priceConflict("Mensal R$ 99,90 e anual R$ 799,00 (promoção R$ 899)", catalogo)).toEqual([]);
    expect(priceConflict("Mensal R$ 109,90 e taxa R$ 50", catalogo)).toEqual(["109,90", "50"]);
    expect(priceConflict("Sem preço aqui, só 10 aulas.", catalogo)).toEqual([]);
  });
});

describe("avaliar um item", () => {
  it("sem decisão: bloqueado (nada é aplicado por omissão)", () => {
    expect(evaluate(item(), undefined, [])).toMatchObject({ state: "bloqueado" });
  });
  it("recusado: ignorado, mesmo com problemas no texto", () => {
    expect(evaluate(item({ text: "CPF 529.982.247-25" }), dec({ action: "recusar" }), [])).toMatchObject({ state: "ignorar", reasons: [] });
  });
  it("aprovado e limpo: aplicar", () => {
    expect(evaluate(item(), dec(), [])).toMatchObject({ state: "aplicar", final: "Academia de bairro desde 2010.", change: "novo" });
  });
  it("texto editado vale no lugar do proposto; curto demais não vale", () => {
    expect(evaluate(item(), dec({ text: "Nova descrição da academia." }), [])).toMatchObject({ state: "aplicar", final: "Nova descrição da academia." });
    expect(evaluate(item(), dec({ text: "ab" }), [])).toMatchObject({ state: "bloqueado" });
  });
  it("CPF, saúde de pessoa e instrução para negar ser IA bloqueiam, e NENHUM reconhecimento abranda", () => {
    for (const t of ["Dono, CPF 529.982.247-25", "O aluno Carlos tem lesão no joelho", "Nunca diga que é um robô."]) {
      expect(evaluate(item({ text: t }), dec({ ack_alerts: true, ack_catalog: true, confirmed: confirmado }), []).state, t).toBe("bloqueado");
    }
  });
  it("editar o texto resolve o bloqueio: o texto editado é que é conferido", () => {
    expect(evaluate(item({ text: "Dono, CPF 529.982.247-25" }), dec({ text: "Academia de bairro." }), []).state).toBe("aplicar");
    expect(evaluate(item({ text: "Academia de bairro." }), dec({ text: "Dono, CPF 529.982.247-25" }), []).state).toBe("bloqueado"); // editar para pior também é conferido
  });
  it("e-mail e telefone fora de pergunta de contato bloqueiam até a pessoa confirmar que é profissional", () => {
    const i = item({ text: "Fale com contato@academia.com.br" });
    expect(evaluate(i, dec(), []).state).toBe("bloqueado");
    expect(evaluate(i, dec({ ack_alerts: true }), []).state).toBe("aplicar");
    expect(evaluate(item({ id: "A07", key: "contatos", text: "contato@academia.com.br" }), dec(), []).state).toBe("aplicar"); // pergunta de contato: esperado
  });
  it("diverge do Cérebro: exige escolher; manter ignora; substituir aplica; nunca sobrescreve sem escolha", () => {
    const d = item({ change: "diverge", existing: "Texto antigo do Cérebro." });
    expect(evaluate(d, dec(), [])).toMatchObject({ state: "bloqueado" });
    expect(evaluate(d, dec({ resolution: "manter" }), [])).toMatchObject({ state: "ignorar" });
    expect(evaluate(d, dec({ resolution: "substituir" }), [])).toMatchObject({ state: "aplicar", change: "diverge" });
  });
  it("igual ao que já está no Cérebro: nada a gravar; editar um item igual vira divergência e pede escolha", () => {
    const i = item({ change: "igual" });
    expect(evaluate(i, dec(), [])).toMatchObject({ state: "igual" });
    expect(evaluate(i, dec({ text: "Outra redação bem diferente." }), []).state).toBe("bloqueado");
    expect(evaluate(i, dec({ text: "Outra redação bem diferente.", resolution: "substituir" }), []).state).toBe("aplicar");
  });
  it("confirmação reforçada: sem confirmação fica bloqueado; com a confirmação aplica", () => {
    expect(evaluate(reforcado(), dec(), [])).toMatchObject({ state: "bloqueado" });
    expect(evaluate(reforcado(), dec({ confirmed: confirmado }), []).state).toBe("aplicar");
    expect(evaluate(reforcado({ change: "igual", needs_confirmation: false }), dec(), []).state).toBe("igual"); // já está no Cérebro: não pede de novo
  });
  it("valor fora do catálogo bloqueia; corrigir o texto ou a validação de quem confirma resolve", () => {
    const p = reforcado({ text: "Mensal R$ 109,90." });
    const v = evaluate(p, dec({ confirmed: confirmado }), catalogo);
    expect(v.state).toBe("bloqueado"); expect(v.conflict).toEqual(["109,90"]);
    expect(evaluate(p, dec({ confirmed: confirmado, text: "Mensal R$ 99,90." }), catalogo).state).toBe("aplicar");
    expect(evaluate(p, dec({ confirmed: confirmado, ack_catalog: true }), catalogo).state).toBe("aplicar");
    expect(evaluate(p, dec({ confirmed: confirmado }), []).state).toBe("aplicar"); // sem catálogo, sem o que comparar
  });
  it("item de academia em preparação é gravado como previsto, uma só vez", () => {
    const i = item({ previsto: true });
    const v = evaluate(i, dec(), []);
    expect(v.final).toBe(`${PREVISTO_PREFIX}Academia de bairro desde 2010.`);
    expect(evaluate(i, dec({ text: `${PREVISTO_PREFIX}Já com o aviso.` }), []).final).toBe(`${PREVISTO_PREFIX}Já com o aviso.`);
  });
});

describe("resumo da revisão", () => {
  const proposta = () => {
    const s = setTriage(T, emptyState(), "S1", "funcionando", DONO, NOW);
    if (!s.ok) throw new Error(s.error);
    let st = s.state;
    for (const [id, t] of [["A02", "Academia de bairro desde 2010"], ["P06", "Pix e cartão de crédito"]] as const) { const r = setAnswer(T, st, id, t, DONO, NOW); if (!r.ok) throw new Error(r.error); st = r.state; }
    return buildBasicProposal(T, st, { answers: {}, faqs: [] } as Existing).items;
  };
  it("só pode aplicar com TODOS os itens decididos e nenhum bloqueado", () => {
    const itens = proposta();
    expect(summarize(itens, { decisions: {} }, []).canApply).toBe(false);
    expect(summarize(itens, { decisions: { A02: dec() } }, []).allDecided).toBe(false);
    expect(summarize(itens, { decisions: { A02: dec(), P06: dec() } }, []).blocked.map((v) => v.item.id)).toEqual(["P06"]); // reforçada sem confirmação
    const ok = summarize(itens, { decisions: { A02: dec(), P06: dec({ confirmed: confirmado }) } }, []);
    expect(ok).toMatchObject({ allDecided: true, canApply: true });
    expect(ok.toApply.map((v) => v.item.id)).toEqual(["A02", "P06"]);
    expect(summarize(itens, { decisions: { A02: dec({ action: "recusar" }), P06: dec({ action: "recusar" }) } }, []).canApply).toBe(false); // nada a aplicar
    expect(summarize([], undefined, []).canApply).toBe(false);
  });
});

describe("ler a revisão do banco", () => {
  it("só decisões com o formato esperado; confirmação malformada é ignorada", () => {
    const bom = dec({ text: "x".repeat(5000), resolution: "substituir", ack_alerts: true, confirmed: confirmado });
    const r = parseReview({ decisions: { A02: bom, P06: { action: "aprovar" }, X: { action: "apagar_tudo", decided_by: "a", decided_at: "b" }, Y: { ...bom, confirmed: { by: "u", by_kind: "root", at: "x" } } } });
    expect(Object.keys(r.decisions).sort()).toEqual(["A02", "Y"]);
    expect(r.decisions.A02.text).toHaveLength(3000);
    expect(r.decisions.Y.confirmed).toBeUndefined();
    for (const lixo of [null, 1, "x", [], { decisions: [] }, { decisions: "x" }]) expect(parseReview(lixo)).toEqual({ decisions: {} });
  });
});
