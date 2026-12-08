import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { reconcileModule, setEnforcement, setModuleStatus, setModuleValidity } from "./actions";
import { signOut } from "@/app/login/actions";
import { Card, Logo, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { isStaff } from "@/lib/data";
import { formatDay, plural } from "@/lib/format";
import { getCompanyModules } from "@/lib/module-admin-data";
import { checkEnforcementChange, disableWarning, ENFORCEMENT_MODES, EVENT_LABEL, moduleViews, validUntilDay } from "@/lib/module-admin";
import { canReconcile, kindLabel, type ReconcilePlan } from "@/lib/module-reconcile";
import { previewAgendaReconcile } from "@/lib/module-reconcile-data";

export const metadata = { title: "Módulos da empresa · Painel Naya" };

const TONE = { off: "muted", shadow: "warn", on: "ok" } as const;

export default async function ModulosEmpresa({ params, searchParams }: PageProps<"/painel/empresa/[slug]/modulos">) {
  const { slug } = await params;
  const sp = await searchParams;
  if (!(await isStaff())) redirect("/painel");
  const data = await getCompanyModules(slug);
  if (!data) notFound();
  const views = moduleViews(data.rows);
  const warning = disableWarning(data.futureAppointments, data.queuedTasks);
  // Prévia da reconciliação (só com a Agenda ativa). Falha na leitura não derruba a página.
  const agenda = views.find((v) => v.key === "agenda");
  let plan: ReconcilePlan | null = null;
  let planFailed = false;
  if (agenda && canReconcile(agenda)) {
    try { plan = await previewAgendaReconcile(data.client.id); } catch { planFailed = true; }
  }

  return (
    <div className="min-h-screen bg-ground">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3"><Logo /><span className="hidden rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent-ink sm:inline">Equipe Naya</span></div>
          <form action={signOut}><button className="text-sm text-muted hover:text-bad">Sair</button></form>
        </div>
      </header>
      <main className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6 sm:px-6">
        <Link href="/painel" className="text-sm text-accent">← Painel Naya</Link>
        <h1 className="font-display text-2xl font-semibold">Módulos de {data.client.name}</h1>
        <Notice message={typeof sp.aviso === "string" ? sp.aviso : undefined} />
        <Card title="Regra de módulos" note={data.client.slug}>
          <div className="flex flex-wrap items-center gap-2"><Pill tone={TONE[data.enforcement]}>{ENFORCEMENT_MODES[data.enforcement].label}</Pill></div>
          <p className="mt-2 text-sm text-muted">{ENFORCEMENT_MODES[data.enforcement].text}</p>
          <div className="mt-4 flex flex-col gap-3">
            {(["off", "shadow", "on"] as const).filter((m) => m !== data.enforcement).map((m) => {
              const c = checkEnforcementChange(data.enforcement, m, views);
              return (
                <form key={m} action={setEnforcement.bind(null, data.client.slug)} className="flex flex-col gap-2 rounded-xl border border-line bg-ground p-3 text-sm">
                  <input type="hidden" name="modo" value={m} />
                  <span><b>{ENFORCEMENT_MODES[m].label}</b>: {ENFORCEMENT_MODES[m].text}</span>
                  {m === "on" && c.ok && (
                    <>
                      <Notice tone="warn">{c.hides.length ? `Vão sumir para a empresa agora: ${c.hides.join(", ")}.` : "Nenhum módulo está desligado ou vencido agora: nada vai sumir."}</Notice>
                      <label className="flex items-center gap-2"><input type="checkbox" name="confirmo" value="1" required className="size-4" /> Entendi e quero ligar a regra nesta empresa</label>
                    </>
                  )}
                  <div><button className={m === "on" ? buttonClass : ghostButtonClass}>Mudar para {ENFORCEMENT_MODES[m].label}</button></div>
                </form>
              );
            })}
          </div>
        </Card>

        {views.map((v) => {
          const off = v.status === "disabled";
          const bind = (fn: typeof setModuleStatus) => fn.bind(null, data.client.slug, v.key);
          return (
            <Card key={v.key} title={v.name} note={v.description}>
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone={v.effective === "ativo" ? "ok" : "bad"}>{v.effective === "ativo" ? "Ativo" : v.effective === "vencido" ? "Vencido" : "Desligado"}</Pill>
                {v.validUntil && <span className="text-xs text-muted">vence em {formatDay(v.validUntil)}</span>}
              </div>

              <form action={bind(setModuleStatus)} className="mt-3 flex flex-col gap-2">
                <input type="hidden" name="acao" value={off ? "ligar" : "desligar"} />
                {!off && v.key === "agenda" && warning && (
                  <>
                    <Notice tone="warn">{warning}</Notice>
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirmo" value="1" required className="size-4" /> Entendi e quero desligar mesmo assim</label>
                  </>
                )}
                <div><button className={off ? buttonClass : ghostButtonClass}>{off ? `Ligar ${v.name}` : `Desligar ${v.name}`}</button></div>
              </form>

              {v.key === "agenda" && (
                <div className="mt-4 rounded-xl border border-line bg-ground p-3 text-sm">
                  <b>Reconciliar tarefas</b>
                  {off || v.expired ? (
                    <p className="mt-1 text-muted">Ligue o módulo (dentro do vencimento) para poder reabrir as tarefas que ficaram canceladas enquanto ele esteve desligado.</p>
                  ) : planFailed ? (
                    <p className="mt-1 text-muted">Não foi possível calcular a prévia agora. Recarregue a página.</p>
                  ) : plan && plan.total === 0 ? (
                    <p className="mt-1 text-muted">Nenhuma tarefa ficou cancelada por módulo desligado. Nada a reconciliar.</p>
                  ) : plan ? (
                    <>
                      <p className="mt-1 text-muted">{plan.total} {plural(plan.total, "tarefa foi cancelada", "tarefas foram canceladas")} porque o módulo estava desligado. Nada volta sozinho: você decide aqui.</p>
                      <ul className="mt-2 list-disc pl-5">
                        <li><b>{plan.reopen.length}</b> voltam para a fila{Object.keys(plan.byKind).length ? ` (${Object.entries(plan.byKind).map(([k, n]) => `${kindLabel(k)}: ${n}`).join(", ")})` : ""}</li>
                        <li>{plan.pastDue} já passaram do horário e não voltam (nada é enviado em atraso)</li>
                        <li>{plan.inactive} são de máquinas desligadas ou arquivadas e não voltam</li>
                      </ul>
                      {plan.reopen.length > 0 && (
                        <form action={bind(reconcileModule)} className="mt-3 flex flex-col gap-2">
                          <label className="flex items-center gap-2"><input type="checkbox" name="confirmo" value="1" required className="size-4" /> Entendi e quero reabrir {plan.reopen.length} {plural(plan.reopen.length, "tarefa", "tarefas")}</label>
                          <div><button className={buttonClass}>Reabrir {plan.reopen.length} {plural(plan.reopen.length, "tarefa", "tarefas")}</button></div>
                          <span className="text-xs text-muted">No envio, a Naya confere de novo se o agendamento ainda vale. Rodar duas vezes não repete nada.</span>
                        </form>
                      )}
                    </>
                  ) : null}
                </div>
              )}

              <form action={bind(setModuleValidity)} className="mt-4 flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-muted">Vence em (último dia de uso)</span>
                  <input type="date" name="vence_em" defaultValue={validUntilDay(v.validUntil)} className={inputClass} />
                </label>
                <button className={ghostButtonClass}>Salvar vencimento</button>
                <span className="text-xs text-muted">Em branco = sem vencimento.</span>
              </form>
            </Card>
          );
        })}

        <Card title="Histórico" note="últimas 20 alterações">
          {data.events.length ? (
            <ul className="flex flex-col divide-y divide-line text-sm">
              {data.events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><b>{EVENT_LABEL[e.action] ?? e.action}</b>{e.module_key === "*" ? "" : ` · ${e.module_key}`}{e.action === "reconciled" && typeof e.summary?.reopened === "number" ? ` · ${e.summary.reopened} ${plural(e.summary.reopened, "tarefa reaberta", "tarefas reabertas")}` : ""}{e.action === "enforcement_changed" ? ` · ${String(e.summary?.from ?? "?")} › ${String(e.summary?.to ?? "?")}` : ""}</span>
                  <span className="text-xs text-muted">{formatDay(e.created_at)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Nenhuma alteração registrada.</p>}
        </Card>
      </main>
    </div>
  );
}
