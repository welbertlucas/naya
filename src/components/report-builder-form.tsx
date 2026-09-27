"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { generateReport } from "@/app/c/[slug]/relatorios/actions";
import { SECTIONS, type SectionKey, TEMPLATES } from "@/lib/report-builder";
import { PERIODS } from "@/lib/reports";

const field = "rounded-lg border border-line bg-ground px-3 py-2 text-sm";

// Monta o pedido do relatório: modelo pronto (marca as seções), período, seções, título e observações.
// O resultado abre como página (PDF), apresentação na tela ou PowerPoint.
function Buttons({ disabled }: { disabled: boolean }) {
  const { pending, data } = useFormStatus();
  const which = data?.get("destino");
  return (
    <>
      <button name="destino" value="documento" disabled={disabled || pending} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-50">
        {pending && which !== "apresentacao" ? "Gerando…" : "Gerar relatório"}
      </button>
      <button name="destino" value="apresentacao" disabled={disabled || pending} className="rounded-lg border border-accent px-4 py-2 text-sm font-medium text-accent hover:bg-accent-soft disabled:opacity-50">
        {pending && which === "apresentacao" ? "Gerando…" : "Gerar apresentação"}
      </button>
    </>
  );
}

export function ReportBuilderForm({ slug, canFinance, initial }: {
  slug: string;
  canFinance: boolean;
  initial: { modelo: string; secoes: SectionKey[]; periodo: string; de: string; ate: string; titulo: string; obs: string };
}) {
  const [model, setModel] = useState(initial.modelo);
  const [picked, setPicked] = useState<SectionKey[]>(initial.secoes);
  const [period, setPeriod] = useState(initial.periodo);
  const allowed = SECTIONS.filter((s) => !("perm" in s) || canFinance).map((s) => s.key);
  const chooseModel = (key: string) => {
    setModel(key);
    const t = TEMPLATES.find((x) => x.key === key);
    if (t) setPicked(t.sections.filter((k) => allowed.includes(k)));
  };
  const toggle = (k: SectionKey) => {
    setModel("personalizado");
    setPicked((all) => (all.includes(k) ? all.filter((x) => x !== k) : SECTIONS.map((s) => s.key).filter((x) => x === k || all.includes(x))));
  };

  return (
    <form action={generateReport} className="flex flex-col gap-6">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="modelo" value={model} />
      <input type="hidden" name="secoes" value={picked.join(",")} />

      <section className="flex flex-col gap-3">
        <h2 className="font-display text-lg font-semibold">1. Escolha um modelo</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {TEMPLATES.map((t) => (
            <button key={t.key} type="button" onClick={() => chooseModel(t.key)} aria-pressed={model === t.key}
              className={`flex flex-col gap-1 rounded-xl border p-4 text-left transition ${model === t.key ? "border-accent bg-accent-soft ring-2 ring-accent/30" : "border-line bg-surface hover:border-accent"}`}>
              <span className="font-semibold">{t.title}</span>
              <span className="text-xs text-muted">{t.text}</span>
              <span className="mt-1 text-[11px] text-muted">{t.sections.filter((k) => allowed.includes(k)).length} seções</span>
            </button>
          ))}
        </div>
        {model === "personalizado" && <p className="text-xs text-muted">Modelo personalizado: você escolheu as seções à mão.</p>}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-display text-lg font-semibold">2. Período</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select name="periodo" value={period} onChange={(e) => setPeriod(e.target.value)} className={field} aria-label="Período">
            {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
          {period === "outro" && (
            <>
              <input type="date" name="de" defaultValue={initial.de} required className={field} aria-label="De" />
              <span className="text-muted">até</span>
              <input type="date" name="ate" defaultValue={initial.ate} required className={field} aria-label="Até" />
            </>
          )}
          <span className="text-xs text-muted">Os números vêm comparados com o período anterior.</span>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-lg font-semibold">3. O que entra no relatório</h2>
          <span className="flex gap-3 text-xs">
            <button type="button" className="text-accent hover:underline" onClick={() => { setModel("personalizado"); setPicked(allowed); }}>Marcar todas</button>
            <button type="button" className="text-muted hover:underline" onClick={() => { setModel("personalizado"); setPicked([]); }}>Limpar</button>
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {SECTIONS.map((s) => {
            const locked = !allowed.includes(s.key);
            return (
              <label key={s.key} className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${locked ? "cursor-not-allowed border-line opacity-50" : picked.includes(s.key) ? "border-accent bg-accent-soft/50" : "border-line bg-surface hover:border-accent"}`}>
                <input type="checkbox" className="mt-0.5 accent-accent" checked={picked.includes(s.key)} disabled={locked} onChange={() => toggle(s.key)} />
                <span className="flex flex-col">
                  <span className="font-medium">{s.title}</span>
                  <span className="text-xs text-muted">{locked ? "Seu cargo não tem acesso ao financeiro." : s.text}</span>
                </span>
              </label>
            );
          })}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-display text-lg font-semibold">4. Título</span>
          <input name="titulo" defaultValue={initial.titulo} maxLength={120} placeholder="Relatório de resultados" className={field} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-display text-lg font-semibold">Observações (opcional)</span>
          <textarea name="obs" defaultValue={initial.obs} maxLength={1500} rows={3} placeholder="Ex.: contexto do mês, decisões que queremos tomar na reunião…" className={field} />
        </label>
      </section>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Buttons disabled={!picked.length} />
        <span className="text-xs text-muted">Fica no histórico abaixo. Depois você edita os slides aqui mesmo e baixa em PDF ou PowerPoint (Canva, Google Apresentações).</span>
      </div>
    </form>
  );
}
