import { addDays } from "@/lib/evo/rules";

// Máquina "Ativos sem passagem" (docs/DESENHO_CONECTOR_EVO.md, decisões H5 e H6): regras PURAS (sem banco, sem rede, sem relógio global).
// Quem entra: aluno ATIVO no EVO que já fez o primeiro contato (escreveu uma vez para a academia; a Naya não abre conversa nova) e está com a última passagem na catraca há N dias ou mais. Uma mensagem por ausência: a chave da execução é a data da última passagem, então só volta a
// valer depois que o aluno passar de novo (outra data). Ligar a máquina não manda de uma vez a quem já estava ausente: só entra quem completa os N dias depois do dia em que ela foi ligada.
export const AUSENCIA = {
  minDays: 3, maxDays: 90, defaultDays: 14,
  dailyCap: 100, // C8: teto diário de mensagens proativas pelo WhatsApp por QR (número sem versão oficial: prudência contra banimento)
  gapSecondsMin: 20, gapSecondsMax: 40, // intervalo entre uma mensagem e outra, para não sair em rajada
  mirrorFreshDays: 7, // só vale a data de passagem de um aluno cujo espelho foi atualizado nesta janela (a volta completa do espelho leva dias)
  maxPerRound: 400, // execuções criadas por rodada do conector (o resto fica para a próxima)
} as const;

export const AUSENCIA_REASON = {
  desligada: "Máquina desligada.",
  passou: "O aluno passou na catraca depois: não está mais ausente.",
  inativo: "O aluno não está mais ativo no EVO.",
  semContato: "O aluno ainda não fez o primeiro contato (nunca escreveu para a academia): a Naya não puxa conversa.",
  semConversa: "Não há conversa de WhatsApp com o aluno por onde enviar.",
  optOut: "Contato optou por sair.",
  semTexto: "Sem texto definido para a mensagem.",
} as const;

export const ausenciaKey = (lastAccess: string) => `ausencia:${lastAccess}`;
export const lastAccessOfKey = (key: string | null | undefined): string | null => (key && /^ausencia:\d{4}-\d{2}-\d{2}$/.test(key) ? key.slice(9) : null);

// Dias entre duas datas (aaaa-mm-dd); negativo se a segunda é anterior.
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

// Os dias da máquina (3 a 90), lidos do passo; fora da faixa ou ilegível = o padrão.
export function ausenciaDays(steps: unknown): number {
  const d = (steps as { days?: unknown }[] | null)?.[0]?.days;
  return typeof d === "number" && Number.isInteger(d) && d >= AUSENCIA.minDays && d <= AUSENCIA.maxDays ? d : AUSENCIA.defaultDays;
}
export const ausenciaText = (steps: unknown): string => {
  const t = (steps as { text?: unknown }[] | null)?.[0]?.text;
  return typeof t === "string" ? t.trim() : "";
};
export const validAusenciaDays = (n: number) => Number.isInteger(n) && n >= AUSENCIA.minDays && n <= AUSENCIA.maxDays;

export type MemberRow = { contactId: string; active: boolean | null; lastAccess: string | null; updatedAt: string };
export type Absent = { contactId: string; lastAccess: string; key: string; daysAway: number };

// Quem fica ausente hoje. "since" = o dia em que a máquina foi ligada (nulo = nunca foi ligada: ninguém). Um contato com mais de uma linha no espelho vale pela passagem mais recente
// das linhas ativas (se alguma linha passou há pouco, ele não está ausente).
export function absentToday(members: readonly MemberRow[], o: { today: string; days: number; since: string | null; now: Date }): Absent[] {
  if (!o.since) return [];
  const fresh = o.now.getTime() - AUSENCIA.mirrorFreshDays * 86_400_000;
  const best = new Map<string, string>();
  for (const m of members) {
    if (m.active !== true || !m.lastAccess) continue;
    if (Date.parse(m.updatedAt) < fresh) continue; // espelho velho demais: a passagem pode ser mais nova do que a que temos
    const cur = best.get(m.contactId);
    if (!cur || m.lastAccess > cur) best.set(m.contactId, m.lastAccess);
  }
  const out: Absent[] = [];
  for (const [contactId, lastAccess] of best) {
    const away = daysBetween(lastAccess, o.today);
    if (away < o.days) continue;
    if (addDays(lastAccess, o.days) < o.since) continue; // já estava ausente antes de a máquina ser ligada
    out.push({ contactId, lastAccess, key: ausenciaKey(lastAccess), daysAway: away });
  }
  return out.sort((a, b) => a.lastAccess.localeCompare(b.lastAccess) || a.contactId.localeCompare(b.contactId)).slice(0, AUSENCIA.maxPerRound);
}

// Horário de cada execução: uma depois da outra, com 20 a 40 s de intervalo (rng entre 0 e 1, injetável nos testes), a partir de "start".
export function staggered(start: Date, count: number, rng: () => number = Math.random): Date[] {
  let t = start.getTime();
  return Array.from({ length: count }, () => {
    const at = new Date(t);
    t += (AUSENCIA.gapSecondsMin + rng() * (AUSENCIA.gapSecondsMax - AUSENCIA.gapSecondsMin)) * 1000;
    return at;
  });
}
