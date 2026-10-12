// Confirmação automática de agendamento: reconhecimento da resposta (isConfirm/isDecline, reaproveitados — nada
// de NLP novo), o contexto gravado no payload (readConfirmacaoAsk) e o encaminhamento de uma recusa pro fluxo já
// existente de cancelar/remarcar (declineAppointment, em reschedule-chat.ts).
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

vi.mock("@/lib/booking", () => ({
  bookingConfig: async () => ({
    client: { id: "empresa-1", slug: "loja", name: "Loja" },
    settings: { enabled: true, needsApproval: false, days: [1, 2, 3, 4, 5, 6], open: "09:00", close: "18:00", step: 30, notice: 2, maxDays: 30 },
    offerings: [], professionals: [], whoDoes: () => [],
  }),
  openDays: () => [], daySlots: async () => [], spIso: (d: string, h: string) => `${d}T${h}:00-03:00`, todayIso: () => "2026-10-01",
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ neq: () => ({ gt: () => ({ order: () => ({ limit: async () => ({
        data: [{ id: "agendamento-1", starts_at: "2026-12-01T13:00:00Z", professional_id: null, offering_id: "serv-1", offerings: { name: "Limpeza de pele" } }],
        error: null,
      }) }) }) }) }) }) }),
    }),
  }),
}));

const { isConfirm, isDecline } = await import("@/lib/booking-chat-rules");
const { confirmedReply, isPlainConfirm, readConfirmacaoAsk } = await import("@/lib/confirmacao-chat-rules");
const { declineAppointment } = await import("@/lib/reschedule-chat");

describe("Reconhecer a resposta à pergunta de confirmação (isConfirm/isDecline reaproveitados)", () => {
  it("'sim' e variações são reconhecidas como confirmação", () => {
    for (const t of ["sim", "sim, confirmo!", "pode confirmar", "confirmado", "perfeito"]) expect(isConfirm(t)).toBe(true);
  });
  it("recusas de presença são reconhecidas", () => {
    // isDecline (booking-chat-rules.ts) é âncorado no início da frase — reaproveitado como está, sem alterar a
    // regra: frases que começam com a negação/cancelamento batem; frases que só mencionam isso no meio não.
    for (const t of ["não vou poder ir", "nao vou conseguir", "cancela", "mudei de ideia, não vou mais"]) expect(isDecline(t)).toBe(true);
  });
  it("resposta ambígua não confirma nem recusa — segue o fluxo normal da conversa", () => {
    for (const t of ["quanto custa?", "que horas é mesmo?", "oi", "talvez"]) {
      expect(isConfirm(t)).toBe(false);
      expect(isDecline(t)).toBe(false);
    }
  });
});

describe("readConfirmacaoAsk: contexto gravado no payload da pergunta", () => {
  it("lê o appointmentId quando o payload é da confirmação", () => {
    expect(readConfirmacaoAsk({ confirmacao: { appointmentId: "agendamento-1" } })).toEqual({ appointmentId: "agendamento-1" });
  });
  it("não confunde com payload de outro fluxo (ask, booking, reschedule)", () => {
    expect(readConfirmacaoAsk({ ask: "nome" })).toBeNull();
    expect(readConfirmacaoAsk({ booking: { step: "faltando" } })).toBeNull();
    expect(readConfirmacaoAsk({ reschedule: { step: "confirmar_cancelar", appointmentId: "1" } })).toBeNull();
    expect(readConfirmacaoAsk(null)).toBeNull();
    expect(readConfirmacaoAsk({ confirmacao: {} })).toBeNull(); // sem appointmentId: não é um contexto válido
  });
});

describe("declineAppointment: encaminha a recusa pro fluxo já existente de cancelar/remarcar", () => {
  it("agendamento conhecido: pergunta se quer cancelar, com o mesmo texto/estado do fluxo de remarcação", async () => {
    const r = await declineAppointment("empresa-1", "loja", "contato-1", "agendamento-1");
    expect(r?.reschedule).toEqual({ step: "confirmar_cancelar", appointmentId: "agendamento-1" });
    expect(r?.text).toMatch(/cancelar/i);
    expect(r?.ok).toBe(false); // ainda não cancelou de verdade — só perguntou
  });

  it("agendamento que não existe mais (ou é de outro contato): não encontra nada, não inventa resposta", async () => {
    const r = await declineAppointment("empresa-1", "loja", "contato-1", "agendamento-inexistente");
    expect(r).toBeNull();
  });
});

describe("confirmedReply: resposta personalizada com fallback no texto padrão", () => {
  const base = { name: "Welbert Lucas", service: "Avaliação de pele", startsAt: "2026-10-13T15:00:00.000Z", timezone: "America/Sao_Paulo" };
  it("usa nome, serviço, dia e hora do agendamento no fuso da empresa", () => {
    expect(confirmedReply(base)).toBe("Prontinho, Welbert! Seu horário de Avaliação de pele em 13/10 às 12:00 está confirmado ✅ Te esperamos.");
    expect(confirmedReply({ ...base, timezone: "America/Manaus" })).toContain("às 11:00");
  });
  it("sem nome real ou sem serviço, omite só o que falta", () => {
    expect(confirmedReply({ ...base, name: null })).toBe("Prontinho! Seu horário de Avaliação de pele em 13/10 às 12:00 está confirmado ✅ Te esperamos.");
    expect(confirmedReply({ ...base, name: "Visitante", service: null })).toBe("Prontinho! Seu horário em 13/10 às 12:00 está confirmado ✅ Te esperamos.");
  });
  it("sem data válida (contexto insuficiente): volta ao texto padrão de sempre", () => {
    const padrao = "Prontinho, confirmado! ✅ Te esperamos.";
    expect(confirmedReply({})).toBe(padrao);
    expect(confirmedReply({ ...base, startsAt: null })).toBe(padrao);
    expect(confirmedReply({ ...base, startsAt: "isto não é data" })).toBe(padrao);
  });
  it("sem fuso informado, usa o de São Paulo", () => {
    expect(confirmedReply({ ...base, timezone: null })).toContain("às 12:00");
  });
});

describe("isPlainConfirm: confirmação curta e inequívoca (usada com atendente humano)", () => {
  it("aceita respostas curtas de confirmação", () => {
    for (const t of ["Confirmo", "sim", "sim, confirmo!", "pode confirmar", "ok"]) expect(isPlainConfirm(t)).toBe(true);
  });
  it("rejeita frase longa, pergunta, recusa e vazio", () => {
    for (const t of ["ok, mas posso mudar o horário depois", "confirmo? que horas", "não vou poder ir", "sim mas não vou", "", "   ", "quanto custa"]) expect(isPlainConfirm(t)).toBe(false);
  });
});

