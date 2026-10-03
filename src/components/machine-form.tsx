"use client";

import { useRef, useState } from "react";
import { createMachine, saveMachine } from "@/app/c/[slug]/maquinas/actions";
import { buttonClass, inputClass } from "@/components/ui";
import { CHANNEL_COLOR } from "@/lib/channels";
import {
  DELAY_UNITS, MACHINE_LAYERS, MACHINE_LIMITS, MACHINE_TRIGGERS, MACHINE_VARS, machineWarnings, splitDelay, type MachineTrigger,
} from "@/lib/maquinas-rules";

const LAYER_LABEL: Record<string, string> = {
  antes: "Antes do atendimento", durante: "Durante a conversa", depois: "Depois do atendimento", relacionamento: "Relacionamento", integracoes: "Integrações",
};

export type MachineFormValue = {
  id?: string; name: string; description: string; layer: string; trigger: string; channels: string[];
  steps: { text: string; delay_minutes: number }[];
};
export type ChannelState = { kind: string; label: string; ready: boolean; note: string };

// Criar/editar uma máquina: nome, camada, gatilho, canais (com o estado real de cada um) e até 3 passos, cada um com
// atraso, texto, botões "Inserir" e prévia. Os valores sempre vão por <input name=...>; a validação de verdade é no servidor.
export function MachineForm({ slug, value, channelStates }: { slug: string; value: MachineFormValue; channelStates: ChannelState[] }) {
  const [trigger, setTrigger] = useState<string>(value.trigger);
  const [channels, setChannels] = useState<string[]>(value.channels);
  const [steps, setSteps] = useState(() => (value.steps.length ? value.steps : [{ text: "", delay_minutes: 0 }]).map((s) => ({ text: s.text, ...splitDelay(s.delay_minutes) })));
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const vars = MACHINE_TRIGGERS[trigger as MachineTrigger]?.vars ?? [];

  function insert(i: number, key: string) {
    const el = refs.current[i];
    const text = steps[i].text;
    const at = el ? [el.selectionStart, el.selectionEnd] : [text.length, text.length];
    const token = `${at[0] > 0 && !/\s/.test(text[at[0] - 1]) ? " " : ""}{${key}}`;
    setSteps((all) => all.map((s, j) => (j === i ? { ...s, text: s.text.slice(0, at[0]) + token + s.text.slice(at[1]) } : s)));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at[0] + token.length, at[0] + token.length); });
  }
  const set = (i: number, patch: Partial<(typeof steps)[number]>) => setSteps((all) => all.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const preview = (t: string) => t.replace(/\{([a-z_]+)\}/g, (whole, k: string) => (vars.includes(k) ? MACHINE_VARS[k]?.example : undefined) ?? whole);
  const delayMinutes = steps.map((s) => ({ delay_minutes: s.value * (s.unit === "dias" ? 1440 : s.unit === "horas" ? 60 : 1) }));

  return (
    <form action={value.id ? saveMachine : createMachine} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      {value.id && <><input type="hidden" name="id" value={value.id} /><input type="hidden" name="back" value={`/${value.id}`} /></>}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-muted">Nome da máquina
          <input name="name" required maxLength={MACHINE_LIMITS.maxName} defaultValue={value.name} className={inputClass} placeholder="Ex.: Pós-atendimento" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">Camada no quadro
          <select name="layer" defaultValue={value.layer} className={inputClass}>
            {MACHINE_LAYERS.map((l) => <option key={l} value={l}>{LAYER_LABEL[l]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">Quando começa
          <select name="trigger" value={trigger} onChange={(e) => setTrigger(e.target.value)} className={inputClass}>
            {(Object.keys(MACHINE_TRIGGERS) as MachineTrigger[]).map((k) => <option key={k} value={k}>{MACHINE_TRIGGERS[k].label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">Descrição (opcional)
          <input name="description" maxLength={MACHINE_LIMITS.maxDescription} defaultValue={value.description} className={inputClass} />
        </label>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">Canais de envio</legend>
        <p className="text-xs text-muted">Cada canal marcado envia por conta própria, no mesmo horário, com histórico separado.</p>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {channelStates.map((c) => {
            const checked = channels.includes(c.kind);
            const blocked = !c.ready && !checked; // quem já estava marcado pode ser desmarcado; um canal fora do ar não pode ser marcado
            return (
              <label key={c.kind} className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${checked ? "border-accent/50" : "border-line"} ${blocked ? "opacity-60" : ""}`}>
                <input type="checkbox" name="channels" value={c.kind} checked={checked} disabled={blocked}
                  onChange={(e) => setChannels((all) => (e.target.checked ? [...all, c.kind] : all.filter((k) => k !== c.kind)))} className="mt-1" />
                <span className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: CHANNEL_COLOR[c.kind] }} /><b>{c.label}</b>
                    <span className={`text-xs ${c.ready ? "text-ok" : "text-warn"}`}>{c.ready ? "conectado" : "não conectado"}</span></span>
                  <span className="text-xs text-muted">{c.note}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">Passos ({steps.length} de {MACHINE_LIMITS.maxSteps})</h3>
        {steps.map((s, i) => {
          const n = i + 1;
          return (
            <div key={i} className="flex flex-col gap-2 rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <b>Passo {n}</b>
                <input type="number" name={`delay_${n}`} min={0} step={1} value={s.value} onChange={(e) => set(i, { value: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} className={`${inputClass} w-24`} />
                <select name={`unit_${n}`} value={s.unit} onChange={(e) => set(i, { unit: e.target.value })} className={inputClass}>
                  {DELAY_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
                <span className="text-xs text-muted">depois do gatilho{s.value === 0 ? " (assim que acontecer)" : ""}</span>
                {steps.length > 1 && i === steps.length - 1 && (
                  <button type="button" onClick={() => setSteps((all) => all.slice(0, -1))} className="ml-auto text-xs text-muted hover:text-bad">Remover passo</button>
                )}
              </div>
              <textarea ref={(el) => { refs.current[i] = el; }} name={`text_${n}`} rows={3} maxLength={MACHINE_LIMITS.maxText} required={i === 0} value={s.text}
                onChange={(e) => set(i, { text: e.target.value })} className={inputClass} placeholder="Escreva a mensagem do cliente" />
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-muted">Inserir:</span>
                {vars.map((k) => (
                  <button key={k} type="button" onClick={() => insert(i, k)} className="rounded-full border border-line px-2.5 py-1 hover:border-accent hover:text-accent">{MACHINE_VARS[k].label}</button>
                ))}
                <span className="ml-auto text-muted">{s.text.length}/{MACHINE_LIMITS.maxText}</span>
              </div>
              <div className="rounded-lg border border-dashed border-line bg-ground p-3 text-sm">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted">Como o cliente vai ver (exemplo)</span>
                <p className="whitespace-pre-wrap">{preview(s.text) || "…"}</p>
              </div>
            </div>
          );
        })}
        {steps.length < MACHINE_LIMITS.maxSteps && (
          <button type="button" onClick={() => setSteps((all) => [...all, { text: "", value: 1, unit: "dias" }])} className="self-start rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-ground">+ Adicionar passo</button>
        )}
      </div>

      <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
        {machineWarnings(channels, delayMinutes).map((w) => <li key={w}>{w}</li>)}
      </ul>
      <button className={`${buttonClass} self-start`}>{value.id ? "Salvar máquina" : "Criar máquina (nasce desligada)"}</button>
    </form>
  );
}
