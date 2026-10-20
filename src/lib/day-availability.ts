import "server-only";
import { explainNoSlots, type NoSlotsReason } from "@/lib/agenda-ui";
import { daySlots, todayIso, type BookingConfig } from "@/lib/booking";

// Horários livres de um dia para a equipe, por profissional. Só leitura e só combina o que daySlots (a mesma conta da
// página pública) já devolve: nada de regra nova de disponibilidade aqui.

export type DayGroup = {
  professionalId: string;
  name: string;
  /** Horário livre e quais serviços cabem nele (um só quando um serviço foi escolhido). */
  slots: { time: string; offerings: { id: string; name: string }[] }[];
};
export type DayAvailability = { groups: DayGroup[]; reason: NoSlotsReason | null };

const DAY_LEVEL = new Set(["data_passada", "dia_fechado", "data_fechada", "fora_da_janela"]);

// offeringId vazio = todos os serviços; professionalId vazio = todos os profissionais.
export async function dayAvailability(cfg: BookingConfig, day: string, offeringId: string, professionalId: string): Promise<DayAvailability> {
  const offerings = offeringId ? cfg.offerings.filter((o) => o.id === offeringId) : cfg.offerings;
  const names = new Map(cfg.professionals.map((p) => [p.id, p.name]));
  const pairs = offerings.flatMap((o) => cfg.whoDoes(o.id).filter((p) => !professionalId || p.id === professionalId).map((p) => ({ o, p })));

  const results = await Promise.all(pairs.map(async ({ o, p }) => ({ o, p, slots: await daySlots(cfg, o.id, day, p.id, null) })));

  const byPro = new Map<string, Map<string, { id: string; name: string }[]>>();
  let anyHeld = false;
  for (const { o, p, slots } of results) {
    for (const s of slots) {
      if (s.held || !s.professionalId) { anyHeld = anyHeld || s.held; continue; }
      const times = byPro.get(p.id) ?? new Map<string, { id: string; name: string }[]>();
      times.set(s.time, [...(times.get(s.time) ?? []), { id: o.id, name: o.name }]);
      byPro.set(p.id, times);
    }
  }
  const groups: DayGroup[] = [...byPro.entries()]
    .map(([id, times]) => ({ professionalId: id, name: names.get(id) ?? "", slots: [...times.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([time, offs]) => ({ time, offerings: offs })) }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  if (groups.length) return { groups, reason: null };

  // Sem nenhum horário: o motivo que os dados provam. Com vários serviços, vale o motivo do dia (igual para todos) ou
  // a falta de profissional em todos; senão, uma mensagem geral (não dá para apontar uma causa só).
  if (!offerings.length) return { groups, reason: { code: "sem_profissional", message: "Nenhum serviço ativo e agendável. Cadastre um em Configurações → Serviços e profissionais." } };
  const reasons = offerings.map((o) => {
    const doing = cfg.whoDoes(o.id);
    return explainNoSlots({
      settings: cfg.settings, schedule: cfg.schedule, day, today: todayIso(), nowMs: Date.now(), durationMin: o.duration, servicePros: doing.length,
      chosenPro: professionalId ? { doesService: doing.some((p) => p.id === professionalId) } : null, anyHeld,
    });
  });
  const dayLevel = reasons.find((r) => DAY_LEVEL.has(r.code));
  if (dayLevel) return { groups, reason: dayLevel };
  if (reasons.length === 1) return { groups, reason: reasons[0] };
  if (reasons.every((r) => r.code === reasons[0].code)) return { groups, reason: reasons[0] };
  return { groups, reason: { code: "ocupado", message: "Nenhum horário livre nesse dia para nenhum serviço. Tente outro dia ou outro profissional." } };
}
