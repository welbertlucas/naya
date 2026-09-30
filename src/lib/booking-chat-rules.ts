// Agendar pela conversa (sem IA): entender um pedido solto ("quero limpeza de pele sábado de manhã"), montar os
// horários livres de verdade e só marcar depois que o cliente confirmar. Sem dependência do servidor, para poder testar.
import { clean } from "@/lib/reply";

const addDaysIso = (day: string, n: number) => new Date(Date.parse(`${day}T15:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weekdayOf = (day: string) => new Date(`${day}T15:00:00Z`).getUTCDay();
const WEEK_LABEL = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
export const dayLabel = (day: string) => `${WEEK_LABEL[weekdayOf(day)]} (${day.slice(8, 10)}/${day.slice(5, 7)})`;

// "hoje", "amanhã", "depois de amanhã" ou o nome de um dia da semana (a próxima ocorrência a partir de hoje;
// "sábado que vem"/"próximo sábado" pula para a semana seguinte mesmo se hoje já for sábado).
const WEEKDAYS: [string, number][] = [["domingo", 0], ["segunda", 1], ["terca", 2], ["quarta", 3], ["quinta", 4], ["sexta", 5], ["sabado", 6]];
export function parseDay(text: string, todayIso: string): string | null {
  const t = clean(text);
  if (/\bhoje\b/.test(t)) return todayIso;
  if (/\bdepois de amanha\b/.test(t)) return addDaysIso(todayIso, 2);
  if (/\bamanha\b/.test(t)) return addDaysIso(todayIso, 1);
  for (const [word, dow] of WEEKDAYS) {
    if (!new RegExp(`\\b${word}\\b`).test(t)) continue;
    let delta = (dow - weekdayOf(todayIso) + 7) % 7;
    if (delta === 0 && /\b(que vem|proximo|proxima|semana que vem)\b/.test(t)) delta = 7;
    return addDaysIso(todayIso, delta);
  }
  return null;
}

// Período do dia: usado para filtrar os horários livres quando o cliente pede "de manhã", "à tarde" etc.
export type Period = "manha" | "tarde" | "noite";
export function parsePeriod(text: string): Period | null {
  const t = clean(text);
  if (/\bmanha\b/.test(t)) return "manha";
  if (/\btarde\b/.test(t)) return "tarde";
  if (/\bnoite\b/.test(t)) return "noite";
  return null;
}
export const inPeriod = (time: string, period: Period) =>
  period === "manha" ? time < "12:00" : period === "tarde" ? time >= "12:00" && time < "18:00" : time >= "18:00";

// Serviço citado na mensagem: só decide quando há um só serviço com o maior número de palavras em comum (sem empate).
export function bestOffering(text: string, offerings: { id: string; name: string }[]): string | null {
  const msg = clean(text).split(" ");
  const scored = offerings.map((o) => {
    const ws = clean(o.name).split(" ").filter((w) => w.length > 3);
    const hit = ws.filter((w) => msg.some((m) => m === w || (m.length > 3 && m.slice(0, 5) === w.slice(0, 5))));
    return { id: o.id, n: hit.length };
  });
  const top = Math.max(0, ...scored.map((s) => s.n));
  const best = top > 0 ? scored.filter((s) => s.n === top) : [];
  return best.length === 1 ? best[0].id : null;
}
// Profissional citado pelo nome ("com a Ana"). Sem menção, a Naya escolhe quem estiver livre.
export function bestProfessional(text: string, professionals: { id: string; name: string }[]): string | null {
  const t = clean(text);
  return professionals.find((p) => clean(p.name).split(" ").some((w) => w.length > 2 && new RegExp(`\\b${w}\\b`).test(t)))?.id ?? null;
}

export const isConfirm = (text: string) => /^(sim+|isso mesmo|isso|confirmo|confirmar|confirmado|pode confirmar|pode marcar|pode|certo|certeza|exato|fechado|perfeito|ok(ay)?)\b/.test(clean(text));
export const isDecline = (text: string) =>
  /^(nao|n|deixa pra la|deixa|esquece|cancela|cancelar)\b/.test(clean(text)) || /\b(nao quero mais|outro horario|outro dia|mudei de ideia)\b/.test(clean(text));

// O número da opção escolhida na lista de horários mostrada.
export type BookingSlot = { time: string; professionalId: string };
export function chooseSlot(text: string, slots: BookingSlot[]): BookingSlot | null {
  const n = clean(text).match(/^(\d{1,2})\b/);
  return n ? slots[Number(n[1]) - 1] ?? null : null;
}

// O que a Naya perguntou por último (guardado em "payload" da resposta), para continuar o agendamento na próxima mensagem.
// "faltando": a pessoa só disse o serviço OU o dia (nunca os dois) — guarda o que já se sabe e espera o resto.
export type BookingAsk =
  | { step: "faltando"; offeringId: string | null; day: string | null; period: Period | null; professionalId: string | null }
  | { step: "escolher"; offeringId: string; day: string; slots: BookingSlot[] }
  | { step: "confirmar"; offeringId: string; day: string; time: string; professionalId: string };
export function readBookingAsk(payload: unknown): BookingAsk | null {
  const b = (payload as { booking?: unknown } | null)?.booking as BookingAsk | undefined;
  return b && (b.step === "escolher" || b.step === "confirmar" || b.step === "faltando") ? b : null;
}

const nameOf = (id: string, professionals: { id: string; name: string }[]) => professionals.find((p) => p.id === id)?.name;
export function slotsMessage(offeringName: string, day: string, slots: BookingSlot[], professionals: { id: string; name: string }[]) {
  const lines = slots.map((s, i) => `${i + 1}️⃣ ${s.time}${nameOf(s.professionalId, professionals) ? ` · ${nameOf(s.professionalId, professionals)}` : ""}`);
  return `Horários livres para ${offeringName}, ${dayLabel(day)}:\n\n${lines.join("\n")}\n\nResponda com o número.`;
}
export const confirmMessage = (offeringName: string, day: string, time: string, professionalName: string | undefined) =>
  `Confirmo ${dayLabel(day)} às ${time}, ${offeringName}${professionalName ? ` com ${professionalName}` : ""}? Responda "sim" para confirmar.`;
export const bookedMessage = (offeringName: string, day: string, time: string, professionalName: string | undefined, cancelPolicy: string | null) =>
  [`Prontinho! ✅ Agendei ${offeringName} para ${dayLabel(day)} às ${time}${professionalName ? `, com ${professionalName}` : ""}.`, cancelPolicy].filter(Boolean).join("\n\n");
// Quando a empresa exige aprovação da equipe: o horário já fica reservado (ninguém mais consegue marcar em cima),
// mas só é confirmado de verdade depois que alguém da equipe aprovar.
export const bookingRequestedMessage = (offeringName: string, day: string, time: string, professionalName: string | undefined) =>
  `Recebi seu pedido! 📝 ${offeringName} para ${dayLabel(day)} às ${time}${professionalName ? `, com ${professionalName}` : ""}. Esse horário já ficou reservado para você; assim que a equipe confirmar, te aviso por aqui. 😊`;
