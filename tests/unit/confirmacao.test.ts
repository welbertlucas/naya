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
const { readConfirmacaoAsk } = await import("@/lib/confirmacao-chat-rules");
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
