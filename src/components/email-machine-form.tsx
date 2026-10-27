import { createEmailMachine, saveEmailMachine } from "@/app/c/[slug]/maquinas/email-marketing/actions";
import { buttonClass, inputClass } from "@/components/ui";
import { EMAIL_LIMITS, type MarketingFilters, type Schedule } from "@/lib/email-marketing-rules";

export type EmailMachineValue = { id?: string; name: string; template_id: string; filters: MarketingFilters; schedule: Schedule; min_interval_days: number | null; date: string; time: string };

const STAGES: [string, string][] = [["novo", "Novos"], ["follow_up", "Em follow-up"], ["qualificado", "Qualificados"], ["agendado", "Agendados"], ["cliente", "Clientes"], ["perdido", "Perdidos"]];

// Criar/editar uma máquina de e-mail marketing: nome, template, público (filtros) e quando enviar. Formulário simples,
// sem JavaScript: a validação de verdade é no servidor (e o banco confere de novo).
// agendaOff (M7): os campos de comparecimento e a etapa "Agendados" somem. Se a máquina já usa um deles, ele continua na tela para salvar não apagar o filtro sem querer.
export function EmailMachineForm({ slug, value, templates, tags, disabled = false, agendaOff = false }: {
  slug: string; value: EmailMachineValue; templates: { id: string; name: string; active: boolean }[]; tags: { tag: string; n: number }[]; disabled?: boolean; agendaOff?: boolean;
}) {
  const f = value.filters, s = value.schedule;
  const show = (v: unknown) => !agendaOff || v !== undefined;
  const num = (v: number | undefined) => (v === undefined ? "" : String(v));
  return (
    <form action={value.id ? saveEmailMachine : createEmailMachine} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      {value.id && <input type="hidden" name="id" value={value.id} />}
      <fieldset disabled={disabled} className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-muted">Nome da máquina
            <input name="name" required maxLength={EMAIL_LIMITS.maxName} defaultValue={value.name} className={inputClass} placeholder="Ex.: Quem não vem há 60 dias" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">Template do e-mail
            <select name="template_id" required defaultValue={value.template_id} className={inputClass}>
              {templates.map((t) => <option key={t.id} value={t.id} disabled={!t.active && t.id !== value.template_id}>{t.name}{t.active ? "" : " (desativado)"}</option>)}
            </select>
          </label>
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-line p-4">
          <h3 className="font-display text-base font-semibold">Quem recebe</h3>
          <p className="text-xs text-muted">Deixe tudo em branco para enviar a todos os contatos com e-mail. Os filtros marcados valem juntos. Quem se descadastrou ou digitou “sair” nunca recebe.</p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {show(f.days_since_attendance_gte) && <label className="flex flex-col gap-1 text-xs text-muted">Não vem há (dias ou mais)
              <input name="days_since_attendance_gte" type="number" min={0} max={3650} defaultValue={num(f.days_since_attendance_gte)} className={inputClass} placeholder="Ex.: 60" />
            </label>}
            {show(f.days_since_attendance_lte) && <label className="flex flex-col gap-1 text-xs text-muted">Última visita há (até X dias)
              <input name="days_since_attendance_lte" type="number" min={0} max={3650} defaultValue={num(f.days_since_attendance_lte)} className={inputClass} />
            </label>}
            {show(f.visits_gte) && <label className="flex flex-col gap-1 text-xs text-muted">Visitou pelo menos (vezes) — “visitou e não voltou”: 1 + “não vem há”
              <input name="visits_gte" type="number" min={0} max={10000} defaultValue={num(f.visits_gte)} className={inputClass} />
            </label>}
            <label className="flex flex-col gap-1 text-xs text-muted">Sem nenhum contato há (dias ou mais)
              <input name="days_since_activity_gte" type="number" min={0} max={3650} defaultValue={num(f.days_since_activity_gte)} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted">Aniversário em até (dias)
              <input name="days_to_birthday_lte" type="number" min={0} max={366} defaultValue={num(f.days_to_birthday_lte)} className={inputClass} placeholder="Ex.: 7" />
            </label>
            <div />
            <label className="flex flex-col gap-1 text-xs text-muted">Cadastrados nos últimos (dias)
              <input name="created_within_days" type="number" min={0} max={3650} defaultValue={num(f.created_within_days)} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted">Cadastrados há mais de (dias)
              <input name="created_before_days" type="number" min={0} max={3650} defaultValue={num(f.created_before_days)} className={inputClass} />
            </label>
          </div>
          <div className="flex flex-col gap-1.5 text-sm">
            <span className="text-xs text-muted">Situação do cliente</span>
            <div className="flex flex-wrap gap-3">
              {STAGES.filter(([k]) => k !== "agendado" || show(f.pipeline_stage_in?.includes(k) ? k : undefined)).map(([k, label]) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" name="pipeline_stage_in" value={k} defaultChecked={f.pipeline_stage_in?.includes(k)} /> {label}</label>)}
            </div>
          </div>
          {tags.length > 0 && (
            <div className="flex flex-col gap-1.5 text-sm">
              <span className="text-xs text-muted">Etiquetas (quem tiver qualquer uma)</span>
              <div className="flex flex-wrap gap-3">
                {tags.slice(0, 30).map(({ tag, n }) => <label key={tag} className="flex items-center gap-1.5"><input type="checkbox" name="tags_any" value={tag} defaultChecked={f.tags_any?.includes(tag)} /> {tag} <span className="text-xs text-muted">({n})</span></label>)}
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-line p-4">
          <h3 className="font-display text-base font-semibold">Quando enviar</h3>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="mode" value="agora" defaultChecked={s.mode === "agora"} /> Assim que eu ligar a máquina</label>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="mode" value="agendado" defaultChecked={s.mode === "agendado"} /> Em uma data:</label>
            <input name="at_date" type="date" defaultValue={value.date} className={inputClass} aria-label="Data do envio" />
            <input name="at_time" type="time" defaultValue={value.time || "09:00"} className={inputClass} aria-label="Horário do envio" />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="mode" value="recorrente" defaultChecked={s.mode === "recorrente"} /> Repetir a cada</label>
            <input name="every_days" type="number" min={1} max={365} defaultValue={s.mode === "recorrente" ? s.every_days : 30} className={`${inputClass} w-20`} aria-label="Dias entre as rodadas" /> dias, às
            <input name="every_time" type="time" defaultValue={s.mode === "recorrente" ? s.time : "09:00"} className={inputClass} aria-label="Horário das rodadas" />
          </div>
          <label className="flex flex-col gap-1 text-xs text-muted md:max-w-sm">O mesmo contato não recebe esta máquina de novo antes de (dias)
            <input name="min_interval_days" type="number" min={1} max={365} defaultValue={value.min_interval_days ?? EMAIL_LIMITS.defaultMinIntervalDays} className={inputClass} />
          </label>
          <p className="text-xs text-muted">Cada rodada confere o público de novo na hora. Além disso, nenhum contato recebe dois e-mails de marketing da empresa com menos de {EMAIL_LIMITS.perContactMinDays} dias de intervalo, e a empresa envia no máximo {EMAIL_LIMITS.dailyPerCompany} por dia. Fora do horário de silêncio da empresa.</p>
        </div>
      </fieldset>
      {!disabled && <button className={`${buttonClass} self-start`}>{value.id ? "Salvar máquina" : "Criar máquina (nasce desligada)"}</button>}
    </form>
  );
}
