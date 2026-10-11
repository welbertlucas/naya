// Follow-up de leads sem agendamento (máquina de sistema, kind 'lead_sem_agendamento'): uma sequência de mensagens que começa
// quando a conversa de um contato SEM agendamento é encerrada, uma por "dia" configurável. Os dias 1, 3 e 7 são só o PADRÃO:
// a empresa adiciona, remove e altera os dias (e o texto de cada um). Regras puras, para a tela, a action e os testes.
import { STOP_WHEN, isStopWhen, unknownVariables, type StopWhen } from "@/lib/maquinas-rules";

export const FOLLOW_UP_LIMITS = { maxSteps: 6, maxDays: 60, maxText: 1000, maxCooldownDays: 365 } as const;
export const FOLLOW_UP_KIND = "lead_sem_agendamento";
export const FOLLOW_UP_NAME = "Follow-up de contatos sem agendamento";

export type FollowUpStep = { days: number; text: string };

// Mesmos padrões gravados pela migração 20261210000001 (empresas novas e existentes).
export const DEFAULT_FOLLOW_UP_STEPS: FollowUpStep[] = [
  { days: 1, text: "Oi, {primeiro_nome}! Aqui é a {assistente}, da {empresa}. Ontem a gente conversou e eu queria saber se ficou alguma dúvida. Posso te ajudar a agendar?" },
  { days: 3, text: "Oi, {primeiro_nome}! Passando para ver se você ainda tem interesse. Se quiser, é só responder por aqui que a gente encontra um horário bom para você." },
  { days: 7, text: "Oi, {primeiro_nome}! Esta é a nossa última mensagem sobre isso, para não incomodar. Se quiser agendar ou tirar alguma dúvida, é só responder por aqui." },
];
export const DEFAULT_FOLLOW_UP_STOP: StopWhen[] = ["respondeu", "agendamento_mudou"];
export const DEFAULT_FOLLOW_UP_COOLDOWN_DAYS = 30;

export type FollowUpInput = {
  rows: { days: string; text: string }[]; // linhas do formulário (as totalmente em branco são ignoradas)
  stop_when?: string[];
  cooldown_days?: string; // vazio ou 0 = sem intervalo
};
export type FollowUpParsed = { steps: FollowUpStep[]; stop_when: StopWhen[] | null; cooldown_days: number | null };

// Valida e normaliza: dias inteiros de 1 a 60, sem repetir, em ordem crescente (ordena sozinho); texto obrigatório.
export function validateFollowUp(input: FollowUpInput): { ok: true; value: FollowUpParsed } | { ok: false; error: string } {
  const rows = input.rows.map((r) => ({ days: r.days.trim(), text: r.text.trim() })).filter((r) => r.days || r.text);
  if (!rows.length) return { ok: false, error: "Deixe pelo menos um dia de follow-up." };
  if (rows.length > FOLLOW_UP_LIMITS.maxSteps) return { ok: false, error: `Use no máximo ${FOLLOW_UP_LIMITS.maxSteps} dias de follow-up.` };
  const steps: FollowUpStep[] = [];
  for (const [i, r] of rows.entries()) {
    const n = i + 1;
    if (!/^\d+$/.test(r.days)) return { ok: false, error: `Linha ${n}: o dia deve ser um número inteiro maior que zero.` };
    const days = Number(r.days);
    if (days < 1 || days > FOLLOW_UP_LIMITS.maxDays) return { ok: false, error: `Linha ${n}: o dia deve ficar entre 1 e ${FOLLOW_UP_LIMITS.maxDays}.` };
    if (!r.text) return { ok: false, error: `Linha ${n}: escreva a mensagem do dia ${days}.` };
    if (r.text.length > FOLLOW_UP_LIMITS.maxText) return { ok: false, error: `Linha ${n}: a mensagem pode ter até ${FOLLOW_UP_LIMITS.maxText} caracteres.` };
    const unknown = unknownVariables(r.text, "conversa_encerrada"); // só dados do contato e da empresa: não há agendamento
    if (unknown.length) return { ok: false, error: `Linha ${n}: ${unknown.map((k) => `{${k}}`).join(", ")} não existe para este follow-up. Use os botões “Inserir”.` };
    steps.push({ days, text: r.text });
  }
  const seen = new Set<number>();
  for (const s of steps) {
    if (seen.has(s.days)) return { ok: false, error: `O dia ${s.days} aparece mais de uma vez. Cada dia só pode ter uma mensagem.` };
    seen.add(s.days);
  }
  steps.sort((a, b) => a.days - b.days);

  const stopRaw = [...new Set(input.stop_when ?? [])];
  if (stopRaw.some((v) => !isStopWhen(v))) return { ok: false, error: "Condição de parada inválida." };
  const stop_when = (Object.keys(STOP_WHEN) as StopWhen[]).filter((k) => stopRaw.includes(k));
  const cdRaw = (input.cooldown_days ?? "").trim();
  if (cdRaw && !/^\d+$/.test(cdRaw)) return { ok: false, error: `O intervalo mínimo deve ser um número inteiro de 0 a ${FOLLOW_UP_LIMITS.maxCooldownDays} dias.` };
  const cooldown = cdRaw ? Number(cdRaw) : 0;
  if (cooldown > FOLLOW_UP_LIMITS.maxCooldownDays) return { ok: false, error: `O intervalo mínimo deve ser um número inteiro de 0 a ${FOLLOW_UP_LIMITS.maxCooldownDays} dias.` };
  return { ok: true, value: { steps, stop_when: stop_when.length ? stop_when : null, cooldown_days: cooldown || null } };
}

// O que está salvo em automations.steps → linhas do formulário (ignora o que não tiver o formato esperado).
export function followUpStepsFromDb(steps: unknown): FollowUpStep[] {
  if (!Array.isArray(steps)) return [];
  return steps.flatMap((s) => {
    const o = s as { days?: unknown; text?: unknown };
    return typeof o?.days === "number" && Number.isInteger(o.days) && typeof o.text === "string" ? [{ days: o.days, text: o.text }] : [];
  });
}
