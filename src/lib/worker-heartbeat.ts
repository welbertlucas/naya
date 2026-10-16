import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { retryOnceOnFutureJwt } from "@/lib/transient-auth";

// F07-B: o worker grava aqui o próprio batimento (tabela worker_heartbeats, só service_role). REGRA DE OURO: gravar o batimento NUNCA pode quebrar
// nem mudar o resultado do worker. Toda função daqui engole as próprias falhas e só avisa no log do servidor.
const WORKER = "automations";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

type Db = ReturnType<typeof createAdminClient>;
export type HeartbeatCounts = Record<string, unknown>;

async function write(label: string, run: (db: Db) => PromiseLike<{ error: { message: string } | null }>) {
  try {
    // Upsert/update do batimento são idempotentes: repetir uma vez o 401 transitório de JWT não tem efeito colateral.
    const db = createAdminClient();
    const { error } = await retryOnceOnFutureJwt(() => run(db), () => console.warn(`worker-heartbeat: JWT no futuro (${label}); tentando mais uma vez`));
    if (error) console.error(`worker-heartbeat: falha ao gravar (${label}): ${error.message.slice(0, 200)}`);
  } catch (e) {
    console.error(`worker-heartbeat: falha ao gravar (${label}): ${message(e)}`);
  }
}

/** A rota já conferiu o segredo. Marca o início da rodada. */
export async function heartbeatStart(): Promise<void> {
  await write("início", (db) => db.from("worker_heartbeats").upsert({ worker: WORKER, last_started_at: new Date().toISOString() }, { onConflict: "worker" }));
}

/** Rodada terminou. Com `error`, registra o erro e NÃO atualiza last_ok_at (o monitor só vê "em dia" depois de uma rodada sem erro). */
export async function heartbeatFinish(result: HeartbeatCounts | null, error: string | null): Promise<void> {
  const now = new Date().toISOString();
  await write("fim", (db) =>
    db.from("worker_heartbeats").update({
      last_finished_at: now, ...(error ? {} : { last_ok_at: now }), last_error: error ? error.slice(0, 300) : null, last_result: result,
    }).eq("worker", WORKER),
  );
}

export const heartbeatErrorText = message;
