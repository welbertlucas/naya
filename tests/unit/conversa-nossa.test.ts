import { describe, expect, it } from "vitest";
import { startedByUs } from "@/lib/lead-rules";

describe("conversa aberta por nós", () => {
  it("primeira mensagem de saída (máquina, equipe ou Naya): não pede cadastro", () => {
    expect(startedByUs({ direction: "out" })).toBe(true);
  });
  it("primeira mensagem do contato, ou conversa sem mensagens: pede como antes", () => {
    expect(startedByUs({ direction: "in" })).toBe(false);
    expect(startedByUs(null)).toBe(false);
    expect(startedByUs(undefined)).toBe(false);
  });
});

import { lastOutIsOurInitiative, ourInitiativeNote, phoneAskAllowed } from "@/lib/lead-rules";

describe("resposta a mensagem enviada por iniciativa nossa", () => {
  it("só máquina (sistema) e equipe contam; a resposta da Naya a uma pergunta não", () => {
    expect(lastOutIsOurInitiative({ author: "sistema" })).toBe(true);
    expect(lastOutIsOurInitiative({ author: "equipe" })).toBe(true);
    expect(lastOutIsOurInitiative({ author: "ia" })).toBe(false);
    expect(lastOutIsOurInitiative(undefined)).toBe(false);
  });
  it("a nota para a IA diz a que o contato está respondendo e proíbe vender e pedir dados", () => {
    const n = ourInitiativeNote({ author: "sistema", payload: { origem: "aniversario" } })!;
    expect(n).toContain("feliz aniversário");
    expect(n).toContain("sem pedir dados");
    expect(ourInitiativeNote({ author: "sistema", payload: { origem: "ativos_sem_passagem" } })).toContain("não aparece na academia");
    expect(ourInitiativeNote({ author: "sistema", payload: { origem: "radar" } })).toContain("Radar");
  });
  it("sem origem: equipe vira 'mensagem da equipe'; sistema vira mensagem automática; Naya não gera nota", () => {
    expect(ourInitiativeNote({ author: "equipe" })).toContain("mensagem da equipe");
    expect(ourInitiativeNote({ author: "sistema", payload: null })).toContain("mensagem automática");
    expect(ourInitiativeNote({ author: "ia" })).toBeNull();
  });
  it("telefone só se pede fora do WhatsApp", () => {
    expect(phoneAskAllowed("whatsapp_gateway")).toBe(false);
    expect(phoneAskAllowed("whatsapp")).toBe(false);
    expect(phoneAskAllowed("instagram")).toBe(true);
  });
});
