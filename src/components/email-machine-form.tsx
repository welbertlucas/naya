import { createEmailMachine, saveEmailMachine } from "@/app/c/[slug]/maquinas/email-marketing/actions";
import Link from "next/link";
import { buttonClass, inputClass } from "@/components/ui";
import type { Audience } from "@/lib/campaign-audience";
import { EMAIL_LIMITS, type Schedule } from "@/lib/email-marketing-rules";

export type EmailMachineValue = { id?: string; name: string; template_id: string; audience: Audience; schedule: Schedule; min_interval_days: number | null; date: string; time: string };

// Criar/editar uma máquina de e-mail marketing: nome, template, público e quando enviar. Formulário simples, sem JavaScript: a validação de verdade é no servidor (e o banco confere de novo).
// M2: o público é escolhido entre os do Radar (lista pronta, filtro salvo, etiquetas, todos); quem monta filtro é o Radar. Máquina antiga com condições soltas as mantém ("keep") até a pessoa trocar.
// Com a Agenda desligada (M7) a página já manda só as listas que não dependem dela.
export function EmailMachineForm({ slug, value, templates, tags, lists, savedFilters, keep, modelo, disabled = false }: {
  slug: string; value: EmailMachineValue; templates: { id: string; name: string; active: boolean }[]; tags: { tag: string; n: number }[];
  lists: { key: string; title: string }[]; savedFilters: { id: string; name: string }[]; keep?: string; modelo?: string; disabled?: boolean;
}) {
  const a = value.audience, s = value.schedule;
  const oneOff = !!value.id && s.mode !== "recorrente"; // M1: só máquinas que já eram de envio único mostram as opções antigas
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
          <p className="text-xs text-muted">O público vem do Radar. Quem se descadastrou ou digitou “sair” nunca recebe.</p>
          {modelo && <input type="hidden" name="modelo" value={modelo} />}
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="type" value="todos" defaultChecked={a.type === "todos"} /> Todos os contatos com e-mail</label>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="type" value="lista" defaultChecked={a.type === "lista"} /> Uma lista pronta do Radar:</label>
            <select name="list" defaultValue={a.type === "lista" ? a.list : ""} className={inputClass} aria-label="Lista pronta do Radar">
              <option value="">Escolha…</option>
              {lists.map((l) => <option key={l.key} value={l.key}>{l.title}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="type" value="filtro" defaultChecked={a.type === "filtro"} /> Um filtro salvo no Radar:</label>
            <select name="filter_id" defaultValue={a.type === "filtro" ? a.filter_id : ""} className={inputClass} aria-label="Filtro salvo no Radar">
              <option value="">Escolha…</option>
              {savedFilters.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
            <Link href={`/c/${slug}/radar#novo-filtro`} className="text-xs text-accent hover:underline">Criar um filtro no Radar</Link>
          </div>
          {tags.length > 0 && (
            <div className="flex flex-col gap-1.5 text-sm">
              <label className="flex items-center gap-2"><input type="radio" name="type" value="etiquetas" defaultChecked={a.type === "etiquetas"} /> Quem tiver alguma destas etiquetas:</label>
              <div className="flex flex-wrap gap-3 pl-6">
                {tags.slice(0, 30).map(({ tag, n }) => <label key={tag} className="flex items-center gap-1.5"><input type="checkbox" name="tags" value={tag} defaultChecked={a.type === "etiquetas" && a.tags.includes(tag)} /> {tag} <span className="text-xs text-muted">({n})</span></label>)}
              </div>
            </div>
          )}
          {keep && (
            <label className="flex items-start gap-2 text-sm"><input type="radio" name="type" value="manter" defaultChecked={a.type === "novo"} className="mt-1" />
              <span>Manter os filtros desta máquina: {keep}<span className="block text-xs text-muted">Criados antes de o público passar a vir do Radar. Para mudar, escolha uma das opções acima.</span></span>
            </label>
          )}
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-line p-4">
          <h3 className="font-display text-base font-semibold">Quando enviar</h3>
          {oneOff ? (
            <>
              <p className="text-xs text-muted">Esta máquina foi criada para um envio único. Ela continua funcionando como está; para um envio único novo, crie uma campanha de e-mail em Marketing Digital.</p>
              <label className="flex items-center gap-2 text-sm"><input type="radio" name="mode" value="agora" defaultChecked={s.mode === "agora"} /> Assim que eu ligar a máquina</label>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <label className="flex items-center gap-2"><input type="radio" name="mode" value="agendado" defaultChecked={s.mode === "agendado"} /> Em uma data:</label>
                <input name="at_date" type="date" defaultValue={value.date} className={inputClass} aria-label="Data do envio" />
                <input name="at_time" type="time" defaultValue={value.time || "09:00"} className={inputClass} aria-label="Horário do envio" />
              </div>
            </>
          ) : (
            <p className="text-xs text-muted">A máquina de e-mail envia de tempos em tempos, sozinha. Para mandar uma vez só (agora ou numa data), use <Link href={`/c/${slug}/campanhas/criador`} className="text-accent hover:underline">Campanhas</Link> e escolha o canal E-mail.</p>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {oneOff ? <label className="flex items-center gap-2"><input type="radio" name="mode" value="recorrente" /> Repetir a cada</label> : <><input type="hidden" name="mode" value="recorrente" /><span>Repetir a cada</span></>}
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
