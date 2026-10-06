import "server-only";
import { dailySummary } from "@/lib/daily-summary";
import { dailySummarySubject, renderDailySummaryEmail } from "@/lib/daily-summary-email";
import { isSummaryHour, localDay, localHour } from "@/lib/daily-summary-rules";
import { sendEmail } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";

type Db = ReturnType<typeof createAdminClient>;
export type SummaryClient = { id: string; slug: string; name: string; timezone: string };
export type SendOutcome = "sent" | "skipped" | "failed";
export type DailySummaryResult = { processed: number; sent: number; skipped: number; failed: number };

// Processa UMA empresa: reivindica o dia (idempotente — ver claim_daily_summary, migration), monta e manda o
// e-mail, registra o resultado. Nunca lança: uma falha aqui nunca pode derrubar o processamento das demais
// empresas no mesmo ciclo do cron (quem chama só precisa iterar, sem try/catch por fora).
export async function processDailySummaryFor(db: Db, client: SummaryClient, now: Date): Promise<SendOutcome> {
  const day = localDay(now, client.timezone);
  const finish = async (status: "enviado" | "falhou", patch: { recipients?: number; error?: string | null; retryable?: boolean }) => {
    await db.from("daily_summary_log").update({ status, updated_at: new Date().toISOString(), ...patch }).eq("client_id", client.id).eq("day", day);
  };

  try {
    const { data: targets } = await db.from("notification_targets").select("address")
      .eq("client_id", client.id).eq("kind", "email").eq("daily_summary", true);
    const recipients = (targets ?? []).map((t) => t.address as string).filter(Boolean);
    if (!recipients.length) return "skipped"; // sem destinatário: nem reivindica, não é uma tentativa

    const { data: claimed } = await db.rpc("claim_daily_summary", { p_client_id: client.id, p_day: day });
    if (!claimed?.length) return "skipped"; // já enviado hoje, ou outra execução do cron já reivindicou

    const content = await dailySummary(client.id, now, client.timezone, db);
    const html = renderDailySummaryEmail(client.name, client.slug, content);
    const subject = dailySummarySubject(client.name, content);

    let sentCount = 0;
    let lastError: string | null = null;
    let allTransient = true;
    for (const to of recipients) {
      // Chave estável por empresa, dia e destinatário: uma nova tentativa nunca duplica um e-mail que o Resend já aceitou.
      const r = await sendEmail(to, subject, html, { idempotencyKey: `naya-resumo-${client.id}-${day}-${to}` });
      if (r.ok) sentCount++;
      else { lastError = r.error; if (!r.transient) allTransient = false; }
    }
    if (sentCount === 0) {
      // Só erro temporário (5xx/429) em todos os destinatários pode ser tentado de novo, numa rodada futura do cron (teto de 3 no claim).
      await finish("falhou", { error: lastError ?? "Nenhum destinatário aceito pelo provedor.", retryable: !!lastError && allTransient });
      return "failed";
    }
    // Sucesso parcial (alguns destinatários aceitos, outros não) ainda conta como "enviado" — o erro do que
    // falhou fica registrado mesmo assim, pra rastreabilidade (não é descartado silenciosamente).
    await finish("enviado", { recipients: sentCount, error: lastError });
    return "sent";
  } catch (e) {
    await finish("falhou", { error: String((e as Error)?.message ?? e) });
    return "failed";
  }
}

// Motor do resumo diário: olha todas as empresas não-demo, filtra pela hora local de cada uma (nunca um horário
// fixo do servidor) e processa só quem bate. Cada empresa é isolada por processDailySummaryFor — nunca lança,
// então uma empresa com problema nunca impede as demais de serem processadas no mesmo ciclo.
export async function processDueDailySummaries(now = new Date()): Promise<DailySummaryResult> {
  const db = createAdminClient();
  const result: DailySummaryResult = { processed: 0, sent: 0, skipped: 0, failed: 0 };
  const [{ data: clients }, { data: settings }] = await Promise.all([
    db.from("clients").select("id, slug, name, timezone").eq("demo", false),
    db.from("client_settings").select("client_id, summary_hour"),
  ]);
  const hourByClient = new Map((settings ?? []).map((s) => [s.client_id as string, s.summary_hour as number]));
  // Resumos de hoje que falharam por erro temporário e ainda têm tentativa: voltam a ser tentados nas horas seguintes do mesmo dia.
  const { data: retries } = await db.from("daily_summary_log").select("client_id, day")
    .eq("status", "falhou").eq("retryable", true).lt("attempts", 3).gte("day", new Date(now.getTime() - 2 * 86400000).toISOString().slice(0, 10));
  const retryKeys = new Set((retries ?? []).map((r) => `${r.client_id}|${r.day}`));

  for (const client of (clients ?? []) as SummaryClient[]) {
    const hour = hourByClient.get(client.id);
    if (hour === undefined) continue;
    const retryToday = retryKeys.has(`${client.id}|${localDay(now, client.timezone)}`) && localHour(now, client.timezone) > hour;
    if (!isSummaryHour(now, client.timezone, hour) && !retryToday) continue;
    result.processed++;
    const outcome = await processDailySummaryFor(db, client, now);
    result[outcome]++;
  }
  return result;
}
