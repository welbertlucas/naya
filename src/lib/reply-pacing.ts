// Ritmo das respostas no WhatsApp por QR (decisão do dono de 06/12/2026). Vale só para o canal whatsapp_gateway; o número oficial e o Instagram não mudam.
// 1. Juntar: ao chegar uma mensagem, a Naya espera JOIN_WAIT_MS; se a mesma pessoa mandar outra nesse tempo, só a última recebe resposta
//    (a IA lê as anteriores no histórico da conversa).
// 2. Atraso variável: a resposta nunca sai antes de 3 a 8 s (sorteado) contados de quando a Naya começou a preparar; se a IA já levou mais que isso, não espera mais nada.
// 3. Teto por número: até REPLY_CAP_PER_MINUTE respostas por minuto (conta no banco, reserve_reply_slot). Sem vez, espera em passos de CAP_RETRY_MS até CAP_WAIT_MS;
//    se ainda não couber, a resposta sai do mesmo jeito (nunca se perde).
// Tudo cabe no tempo do webhook (60 s): 6 + preparo da IA + até 15 de espera da vez, com o atraso sobreposto ao preparo.
// Falha do banco nunca impede nem atrasa a resposta além desses limites.
export const PACED_KINDS = new Set(["whatsapp_gateway"]);
export const JOIN_WAIT_MS = 6000;
export const DELAY_MIN_MS = 3000;
export const DELAY_MAX_MS = 8000;
export const REPLY_CAP_PER_MINUTE = 20;
export const CAP_WAIT_MS = 15000;
export const CAP_RETRY_MS = 3000;

export const isPaced = (kind: string | null | undefined) => !!kind && PACED_KINDS.has(kind);

// Relógio trocável (os testes trocam por um instantâneo, em tests/support/ritmo-respostas.ts).
export const pacingClock = {
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  random: () => Math.random(),
  now: () => Date.now(),
};

// Quanto ainda esperar antes de mandar: o alvo sorteado entre DELAY_MIN_MS e DELAY_MAX_MS menos o tempo que já passou desde o início do preparo.
export function remainingDelayMs(random: number, elapsedMs: number): number {
  const r = Math.min(Math.max(random, 0), 1);
  const target = DELAY_MIN_MS + Math.round(r * (DELAY_MAX_MS - DELAY_MIN_MS));
  return Math.max(0, target - Math.max(0, elapsedMs));
}

type Reserve = () => Promise<boolean | null>; // null = o banco não respondeu (não segura a resposta)

// Espera a vez no teto do número. Devolve "agora" (coube de primeira), "esperou" (coube depois de esperar) ou "sem_vez" (passou do tempo: manda assim mesmo).
export async function waitForReplySlot(reserve: Reserve, clock: Pick<typeof pacingClock, "sleep"> = pacingClock): Promise<"agora" | "esperou" | "sem_vez"> {
  let waited = 0;
  for (;;) {
    const ok = await reserve().catch(() => null);
    if (ok !== false) return waited ? "esperou" : "agora";
    if (waited + CAP_RETRY_MS > CAP_WAIT_MS) return "sem_vez";
    await clock.sleep(CAP_RETRY_MS);
    waited += CAP_RETRY_MS;
  }
}
