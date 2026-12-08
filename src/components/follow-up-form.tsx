"use client";

import { useState, useTransition, type FormEvent } from "react";
import { saveFollowUp } from "@/app/c/[slug]/maquinas/actions";
import { buttonClass, inputClass } from "@/components/ui";
import { DEFAULT_FOLLOW_UP_STEPS, FOLLOW_UP_LIMITS, type FollowUpStep } from "@/lib/follow-up-rules";
import { MACHINE_VARS, STOP_WHEN, type StopWhen } from "@/lib/maquinas-rules";
import { plural } from "@/lib/format";

const VARS = ["primeiro_nome", "nome", "empresa", "assistente"];

// Editor dos dias do follow-up: adicionar, remover e alterar o dia e a mensagem de cada um (1 a 6 dias, de 1 a 60). "Restaurar
// padrão" volta aos dias 1, 3 e 7. A validação de verdade é no servidor (follow-up-rules.ts) e, de novo, no banco.
export function FollowUpForm({ slug, id, steps, stopWhen, cooldownDays }: { slug: string; id: string; steps: FollowUpStep[]; stopWhen: string[]; cooldownDays: number | null }) {
  const [rows, setRows] = useState<{ days: string; text: string }[]>(() => (steps.length ? steps : DEFAULT_FOLLOW_UP_STEPS).map((s) => ({ days: String(s.days), text: s.text })));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const nextDay = () => String(Math.min(FOLLOW_UP_LIMITS.maxDays, Math.max(0, ...rows.map((r) => Number(r.days) || 0)) + 2));
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setError(null);
    startTransition(async () => { const r = await saveFollowUp(null, data); setError(r?.error ?? null); });
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} /><input type="hidden" name="back" value={`/${id}`} />
      <div className="flex flex-col gap-3">
        {rows.map((r, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <b>Mensagem {i + 1}</b><span className="text-xs text-muted">Enviar</span>
              <input type="number" name={`days_${i + 1}`} min={1} max={FOLLOW_UP_LIMITS.maxDays} step={1} value={r.days} onChange={(e) => set(i, { days: e.target.value })} className={`${inputClass} w-20`} aria-label={`Dia da mensagem ${i + 1}`} />
              <span className="text-xs text-muted">{plural(Number(r.days), "dia", "dias")} depois que a conversa for encerrada</span>
              {rows.length > 1 && <button type="button" onClick={() => setRows((all) => all.filter((_, j) => j !== i))} className="ml-auto text-xs text-bad hover:underline">Remover</button>}
            </div>
            <textarea name={`text_${i + 1}`} rows={3} maxLength={FOLLOW_UP_LIMITS.maxText} value={r.text} onChange={(e) => set(i, { text: e.target.value })} className={inputClass} />
            <div className="flex flex-wrap gap-1.5 text-xs">
              {VARS.map((k) => (
                <button key={k} type="button" title={`Exemplo: ${MACHINE_VARS[k].example}`} onClick={() => set(i, { text: `${r.text}${r.text && !/\s$/.test(r.text) ? " " : ""}{${k}}` })} className="rounded-full border border-line px-2.5 py-1 hover:border-accent">
                  Inserir {MACHINE_VARS[k].label.toLowerCase()}
                </button>
              ))}
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {rows.length < FOLLOW_UP_LIMITS.maxSteps && (
            <button type="button" onClick={() => setRows((all) => [...all, { days: nextDay(), text: "" }])} className="rounded-lg border border-line px-3 py-1.5 text-sm hover:border-accent">+ Adicionar dia</button>
          )}
          <button type="button" onClick={() => setRows(DEFAULT_FOLLOW_UP_STEPS.map((s) => ({ days: String(s.days), text: s.text })))} className="rounded-lg border border-line px-3 py-1.5 text-sm hover:border-accent">Restaurar padrão (dias 1, 3 e 7)</button>
        </div>
        <p className="text-xs text-muted">De 1 a {FOLLOW_UP_LIMITS.maxSteps} dias, cada um de 1 a {FOLLOW_UP_LIMITS.maxDays}, sem repetir (a ordem é ajustada ao salvar). Mudar os dias vale para as próximas conversas encerradas; o texto vale também para o que já está na fila.</p>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-line p-3">
        <fieldset className="flex flex-col gap-1.5 text-sm">
          <legend className="mb-1 text-xs text-muted">Parar quando (a mensagem que ainda não saiu é cancelada)</legend>
          {(Object.keys(STOP_WHEN) as StopWhen[]).map((k) => (
            <label key={k} className="flex items-center gap-2"><input type="checkbox" name="stop_when" value={k} defaultChecked={stopWhen.includes(k)} /> {STOP_WHEN[k].label}</label>
          ))}
          <p className="text-xs text-muted">“O contato responder” vale para qualquer canal. “O contato agendar” cancela o que falta se ele marcar um horário.</p>
        </fieldset>
        <label className="flex flex-col gap-1 text-xs text-muted">Intervalo mínimo entre sequências (dias)
          <input type="number" name="cooldown_days" min={0} max={FOLLOW_UP_LIMITS.maxCooldownDays} step={1} defaultValue={cooldownDays ?? ""} placeholder="Sem intervalo" className={`${inputClass} w-40`} />
          <span>Se o contato já teve um follow-up há menos dias que isso, uma nova conversa encerrada não começa outra sequência.</span>
        </label>
      </div>

      {error && <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p>}
      <button disabled={pending} className={`${buttonClass} self-start`}>{pending ? "Salvando…" : "Salvar follow-up"}</button>
    </form>
  );
}
