"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { createMachine, saveMachine, type MachineFormState } from "@/app/c/[slug]/maquinas/actions";
import { buttonClass, ChannelBadge, inputClass } from "@/components/ui";
import {
  DELAY_UNITS, MACHINE_LAYERS, MACHINE_LIMITS, MACHINE_TRIGGERS, MACHINE_VARS, STOP_WHEN, isAgendaTrigger, machineWarnings, splitDelay, triggersFor, type MachineTrigger, type StopWhen,
} from "@/lib/maquinas-rules";

const LAYER_LABEL: Record<string, string> = {
  antes: "Antes do atendimento", durante: "Durante a conversa", depois: "Relacionamento",
};

export type MachineFormValue = {
  id?: string; name: string; description: string; layer: string; trigger: string;
  channels: string[]; // canais padrão: valem para o passo antigo (C.1) que não tem canal próprio
  steps: { text?: string; delay_minutes: number; channels?: string[]; email_template_id?: string }[];
  stop_when?: string[] | null; cooldown_days?: number | null;
};
// "status" troca o texto padrão (conectado / não conectado), usado no E-mail (serviço ligado / ainda não ligado).
// "attention" mostra o estado em laranja mesmo com o canal selecionável (E-mail com o serviço ainda desligado).
export type ChannelState = { kind: string; label: string; ready: boolean; note: string; status?: string; attention?: boolean };
export type TemplateOption = { id: string; name: string; active: boolean };

// Criar/editar uma máquina: nome, camada, gatilho, canais (com o estado real de cada um) e até 3 passos, cada um com
// atraso, texto, botões "Inserir" e prévia. Os valores sempre vão por <input name=...>; a validação de verdade é no servidor.
// agendaOff (M6): os gatilhos de agendamento somem; o da própria máquina continua na lista, para a edição não trocar o gatilho sem querer.
export function MachineForm({ slug, value, channelStates, emailTemplates, agendaOff = false }: { slug: string; value: MachineFormValue; channelStates: ChannelState[]; emailTemplates: TemplateOption[]; agendaOff?: boolean }) {
  const [trigger, setTrigger] = useState<string>(value.trigger);
  // O envio é feito aqui (e não por <form action>): o React 19 limpa o formulário depois de uma action e deixaria selects e
  // caixas de seleção fora de sincronia com o estado. Assim, se a validação falhar, tudo o que foi digitado continua na tela.
  const [name, setName] = useState(value.name);
  const [description, setDescription] = useState(value.description);
  // "relacionamento" e "integracoes" (antigas) não têm mais coluna no quadro: valem como "depois" (Relacionamento).
  const [layer, setLayer] = useState(LAYER_LABEL[value.layer] ? value.layer : "depois");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [error]);
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const run: (prev: MachineFormState, form: FormData) => Promise<MachineFormState> = value.id ? saveMachine : createMachine;
    setError(null);
    startTransition(async () => { const r = await run(null, data); setError(r?.error ?? null); }); // sucesso redireciona
  }
  const firstReady = channelStates.find((c) => c.ready)?.kind;
  // Cada passo escolhe os seus canais. Passo antigo sem canal próprio herda os da máquina; passo novo começa no primeiro canal conectado.
  const defaultTemplate = emailTemplates.find((t) => t.active)?.id ?? "";
  const [steps, setSteps] = useState(() => (value.steps.length ? value.steps : [{ text: "", delay_minutes: 0 }])
    .map((s) => ({ text: s.text ?? "", email_template_id: s.email_template_id ?? defaultTemplate, channels: s.channels ?? (value.channels.length ? value.channels : firstReady ? [firstReady] : []), ...splitDelay(s.delay_minutes) })));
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
  const stepInfo = steps.map((s) => ({ delay_minutes: s.value * (s.unit === "dias" ? 1440 : s.unit === "horas" ? 60 : 1), channels: s.channels }));
  const toggleChannel = (i: number, kind: string, on: boolean) =>
    setSteps((all) => all.map((st, j) => (j === i ? { ...st, channels: on ? [...st.channels, kind] : st.channels.filter((k) => k !== kind) } : st)));

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      {value.id && <><input type="hidden" name="id" value={value.id} /><input type="hidden" name="back" value={`/${value.id}`} /></>}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-muted">Nome da máquina
          <input name="name" required maxLength={MACHINE_LIMITS.maxName} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="Ex.: Pós-atendimento" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">Camada no quadro
          <select name="layer" value={layer} onChange={(e) => setLayer(e.target.value)} className={inputClass}>
            {MACHINE_LAYERS.filter((l) => LAYER_LABEL[l]).map((l) => <option key={l} value={l}>{LAYER_LABEL[l]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">Quando começa
          <select name="trigger" value={trigger} onChange={(e) => setTrigger(e.target.value)} className={inputClass}>
            {triggersFor(agendaOff, value.id ? value.trigger : null).map((k) => <option key={k} value={k}>{MACHINE_TRIGGERS[k].label}{agendaOff && isAgendaTrigger(k) ? " (precisa da Agenda)" : ""}</option>)}
          </select>
          {trigger === "aniversario" && (
            <span className="text-xs">Uma vez por ano, no dia do aniversário (fuso da empresa), para quem tem a data de nascimento cadastrada. Só alcança quem já conversou pelo canal; no WhatsApp, até 24h depois da última mensagem do cliente. Só as informações do contato podem ser usadas na mensagem.</span>
          )}
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">Descrição (opcional)
          <input name="description" maxLength={MACHINE_LIMITS.maxDescription} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
        </label>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">Passos ({steps.length} de {MACHINE_LIMITS.maxSteps})</h3>
        {steps.map((s, i) => {
          const n = i + 1;
          return (
            <div key={i} className="flex flex-col gap-2 rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <b>Passo {n}</b><span className="text-xs text-muted">Quando manda:</span>
                <input type="number" name={`delay_${n}`} min={0} step={1} value={s.value} onChange={(e) => set(i, { value: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} className={`${inputClass} w-24`} />
                <select name={`unit_${n}`} value={s.unit} onChange={(e) => set(i, { unit: e.target.value })} className={inputClass}>
                  {DELAY_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
                <span className="text-xs text-muted">depois do gatilho{s.value === 0 ? " (assim que acontecer)" : ""}</span>
                {steps.length > 1 && i === steps.length - 1 && (
                  <button type="button" onClick={() => setSteps((all) => all.slice(0, -1))} className="ml-auto text-xs text-muted hover:text-bad">Remover passo</button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
                <span className="text-xs text-muted">Por onde sai:</span>
                {channelStates.map((c) => {
                  const checked = s.channels.includes(c.kind);
                  const blocked = !c.ready && !checked; // quem já estava marcado pode ser desmarcado; um canal fora do ar não pode ser marcado
                  return (
                    <label key={c.kind} title={c.note} className={`flex items-center gap-1.5 ${blocked ? "opacity-60" : ""}`}>
                      <input type="checkbox" name={`channels_${n}`} value={c.kind} checked={checked} disabled={blocked} onChange={(e) => toggleChannel(i, c.kind, e.target.checked)} />
                      <ChannelBadge kind={c.kind} />
                      <span className={`text-xs ${c.ready && !c.attention ? "text-ok" : "text-warn"}`}>{c.status ?? (c.ready ? "conectado" : "não conectado")}</span>
                    </label>
                  );
                })}
              </div>
              {s.channels.includes("email") && (
                <label className="flex flex-col gap-1 text-xs text-muted">Template do e-mail deste passo
                  <select name={`email_template_${n}`} required value={s.email_template_id} onChange={(e) => set(i, { email_template_id: e.target.value })} className={`${inputClass} md:max-w-sm`}>
                    <option value="" disabled>Escolha um template</option>
                    {emailTemplates.map((t) => <option key={t.id} value={t.id} disabled={!t.active && t.id !== s.email_template_id}>{t.name}{t.active ? "" : " (desativado)"}</option>)}
                  </select>
                  {emailTemplates.find((t) => t.id === s.email_template_id && !t.active) && (
                    <span role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-warn">
                      Este template está desativado: o e-mail deste passo fica pulado até você escolher outro ou reativá-lo em Marketing Digital › E-mail Marketing. Você pode continuar editando a máquina.
                    </span>
                  )}
                  <span>O assunto, o conteúdo e o botão vêm do template. Crie ou edite em <a href={`/c/${slug}/campanhas/email-marketing`} target="_blank" rel="noreferrer" className="text-accent hover:underline">Marketing Digital › E-mail Marketing</a>.</span>
                </label>
              )}
              {s.channels.some((k) => k === "whatsapp") ? (
                <>
                <textarea ref={(el) => { refs.current[i] = el; }} name={`text_${n}`} rows={3} maxLength={MACHINE_LIMITS.maxText} required value={s.text}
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
                </>
              ) : s.channels.includes("email") ? <p className="text-xs text-muted">Passo só de e-mail: o conteúdo vem do template escolhido.</p> : null}
            </div>
          );
        })}
        {steps.length < MACHINE_LIMITS.maxSteps && (
          <button type="button" onClick={() => setSteps((all) => [...all, { text: "", email_template_id: defaultTemplate, value: 1, unit: "dias", channels: all[all.length - 1]?.channels ?? [] }])} className="self-start rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">+ Adicionar passo</button>
        )}
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-line p-3">
        <h3 className="text-sm font-semibold">Quando parar e com que frequência</h3>
        <fieldset className="flex flex-col gap-1.5 text-sm">
          <legend className="mb-1 text-xs text-muted">Parar quando (a mensagem que ainda não saiu é cancelada)</legend>
          {(Object.keys(STOP_WHEN) as StopWhen[]).map((k) => (
            <label key={k} className="flex items-center gap-2">
              <input type="checkbox" name="stop_when" value={k} defaultChecked={(value.stop_when ?? []).includes(k)} /> {STOP_WHEN[k].label}
            </label>
          ))}
          <p className="text-xs text-muted">“O contato responder” vale para qualquer canal. “O contato agendar” vale para gatilhos sem agendamento (como a conversa encerrada); nos demais, a máquina já para sozinha se o agendamento mudar.</p>
        </fieldset>
        <label className="flex flex-col gap-1 text-xs text-muted">Intervalo mínimo entre envios (dias)
          <input type="number" name="cooldown_days" min={0} max={MACHINE_LIMITS.maxCooldownDays} step={1} defaultValue={value.cooldown_days ?? ""} placeholder="Sem intervalo" className={`${inputClass} w-40`} />
          <span>Se o contato já recebeu esta máquina há menos dias que isso, ela não começa de novo. Vazio ou 0 = sem intervalo.</span>
        </label>
      </div>

      <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
        {machineWarnings(stepInfo).map((w) => <li key={w}>{w}</li>)}
      </ul>
      <div ref={errorRef} aria-live="polite">
        {error && <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p>}
      </div>
      <button disabled={pending} className={`${buttonClass} self-start`}>{pending ? "Salvando…" : value.id ? "Salvar máquina" : "Criar máquina (nasce desligada)"}</button>
    </form>
  );
}
