import { addNationalHolidays, clearWeeklyHours, deleteException, saveException, saveWeeklyHours } from "@/app/c/[slug]/configuracoes/actions";
import { HoursCopy } from "@/components/horarios-client";
import { Card, Field, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { describeOpening, describeWeek, nationalHolidays, type ExceptionRow, type WeeklyRow } from "@/lib/schedule-rules";

const DAYS = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const ORDER = [1, 2, 3, 4, 5, 6, 0]; // a semana da empresa começa na segunda
const t = (v: string | null | undefined) => (v ? String(v).slice(0, 5) : "");
const br = (day: string) => `${day.slice(8)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
const weekdayName = (day: string) => DAYS[new Date(`${day}T12:00:00Z`).getUTCDay()];

type Props = { slug: string; weekly: WeeklyRow[]; uniform: { days: number[]; open: string; close: string }; exceptions: (ExceptionRow & { id: string })[]; today: string };

// Horários por dia da semana: funcionamento (quando a empresa está aberta) e janela de agendamento (quando aceita marcar).
export function WeeklyHoursCard({ slug, weekly, uniform, exceptions = [], today }: Pick<Props, "slug" | "weekly" | "uniform"> & { exceptions?: ExceptionRow[]; today?: string }) {
  const active = weekly.length > 0;
  const rowFor = (i: number) => {
    const r = weekly.find((x) => x.weekday === i);
    // Sem horários por dia ainda, a tela já vem preenchida com o horário único atual.
    return r ?? { weekday: i, isOpen: !active && uniform.days.includes(i), open: uniform.open, close: uniform.close, bookFrom: null, bookUntil: null };
  };
  return (
    <Card id="horarios-por-dia" className="scroll-mt-4" title="Horários por dia da semana" note={active ? "em uso" : "opcional"}>
      <p className="text-sm text-muted">
        {active
          ? `Em uso: ${describeWeek({ uniform, weekly, exceptions: [] })}.`
          : "Hoje todos os dias usam o mesmo horário. Preencha o quadro abaixo: é ele que a Naya passa a informar aos clientes."}
      </p>
      {active
        ? <p className="rounded-lg bg-ground px-3 py-2 text-sm"><strong className="font-medium">A Naya responde:</strong> {describeOpening({ uniform, weekly, exceptions }, { today })}</p>
        : <p className="rounded-lg bg-ground px-3 py-2 text-sm text-muted">Enquanto o quadro não for salvo, a Naya usa só o texto de horário que está no Cérebro (ela não inventa horário).</p>}
      <form id="quadro-horarios" action={saveWeeklyHours} className="flex flex-col gap-3">
        <input type="hidden" name="slug" value={slug} />
        <HoursCopy formId="quadro-horarios" />
        <ul className="flex flex-col gap-2">
          {ORDER.map((i) => {
            const r = rowFor(i);
            return (
              <li key={i} className="flex flex-col gap-2 rounded-lg border border-line p-3">
                <div className="grid grid-cols-2 items-end gap-2 xl:grid-cols-[170px_repeat(2,minmax(0,160px))]">
                  <label className="col-span-2 flex items-center gap-2 text-sm font-medium xl:col-span-1 xl:pb-2">
                    <input type="checkbox" name={`open_${i}`} defaultChecked={r.isOpen} /> {DAYS[i]}
                  </label>
                  <Field label="Abre às"><input type="time" name={`from_${i}`} defaultValue={t(r.open)} className={inputClass} /></Field>
                  <Field label="Fecha às"><input type="time" name={`to_${i}`} defaultValue={t(r.close)} className={inputClass} /></Field>
                </div>
                <details className="text-xs text-muted">
                  <summary className="cursor-pointer">Janela de agendamento (opcional)</summary>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:max-w-md">
                    <Field label="Agendar de"><input type="time" name={`bfrom_${i}`} defaultValue={t(r.bookFrom)} className={inputClass} /></Field>
                    <Field label="Agendar até"><input type="time" name={`buntil_${i}`} defaultValue={t(r.bookUntil)} className={inputClass} /></Field>
                  </div>
                  <p className="mt-1">Vazio = igual ao funcionamento. Só vale para quem usa a Agenda.</p>
                </details>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted">Dia sem a caixa marcada fica fechado. Uma faixa por dia: se a academia fecha para o almoço, escreva isso no texto de horário do Cérebro (a Naya o anexa à resposta). Feriados e datas especiais ficam no cartão abaixo. <strong className="font-medium">Atenção:</strong> este horário também define quando a Naya envia lembretes e pesquisas automáticas.</p>
        <div className="flex flex-wrap gap-2"><button className={buttonClass}>Salvar horários por dia</button></div>
      </form>
      {active && (
        <form action={clearWeeklyHours} className="border-t border-line pt-3">
          <input type="hidden" name="slug" value={slug} />
          <button className={ghostButtonClass}>Voltar ao horário padrão (o mesmo para todos os dias)</button>
        </form>
      )}
    </Card>
  );
}

// Feriados e datas especiais: fechado ou horário especial numa data. Feriados nacionais são sugestão: só fecham se a pessoa marcar e confirmar.
export function SpecialDatesCard({ slug, exceptions, today }: Pick<Props, "slug" | "exceptions" | "today">) {
  const year = Number(today.slice(0, 4));
  const taken = new Set(exceptions.map((e) => e.day));
  const suggestions = [year, year + 1].flatMap((y) => nationalHolidays(y)).filter((h) => h.day >= today && !taken.has(h.day)).slice(0, 14);
  return (
    <Card id="datas-especiais" className="scroll-mt-4" title="Feriados e datas especiais" note="valem só para a data">
      <p className="text-sm text-muted">Nessas datas vale o que está aqui, e não o horário da semana. Feriados estaduais e municipais você cadastra à mão.</p>
      <ul className="flex flex-col divide-y divide-line">
        {exceptions.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span>
              <strong>{br(e.day)}</strong> <span className="text-muted">({weekdayName(e.day)})</span>
              {" · "}{e.kind === "fechado" ? "Fechado" : `Horário especial, ${t(e.open)} às ${t(e.close)}${e.bookFrom ? ` (agenda ${t(e.bookFrom)} às ${t(e.bookUntil)})` : ""}`}
              {e.label ? <span className="text-muted"> · {e.label}</span> : null}
            </span>
            <form action={deleteException}>
              <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={e.id} />
              <button className="text-xs text-muted hover:text-bad">Remover</button>
            </form>
          </li>
        ))}
        {exceptions.length === 0 && <li className="py-2 text-sm text-muted">Nenhuma data cadastrada.</li>}
      </ul>

      <form action={saveException} className="flex flex-col gap-3 border-t border-line pt-4">
        <input type="hidden" name="slug" value={slug} />
        <h3 className="text-sm font-medium">Adicionar data</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Data"><input type="date" name="day" required min={today} className={inputClass} /></Field>
          <Field label="O que acontece">
            <select name="kind" defaultValue="fechado" className={inputClass}>
              <option value="fechado">Empresa fechada</option>
              <option value="horario_especial">Horário especial</option>
            </select>
          </Field>
          <Field label="Nome (opcional)"><input name="label" maxLength={80} placeholder="Ex.: Feriado municipal" className={inputClass} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Abre às (horário especial)"><input type="time" name="from" className={inputClass} /></Field>
          <Field label="Fecha às"><input type="time" name="to" className={inputClass} /></Field>
          <Field label="Agendar de"><input type="time" name="bfrom" className={inputClass} /></Field>
          <Field label="Agendar até"><input type="time" name="buntil" className={inputClass} /></Field>
        </div>
        <p className="text-xs text-muted">Os horários só valem para “Horário especial”. Em “Empresa fechada”, ninguém consegue agendar nessa data.</p>
        <div><button className={buttonClass}>Salvar data</button></div>
      </form>

      {suggestions.length > 0 && (
        <form action={addNationalHolidays} className="flex flex-col gap-3 border-t border-line pt-4">
          <input type="hidden" name="slug" value={slug} />
          <h3 className="text-sm font-medium">Feriados nacionais</h3>
          <p className="text-xs text-muted">Marque os dias em que a empresa fecha e confirme. Pontos facultativos (como Carnaval) vêm desmarcados, porque muita empresa abre.</p>
          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {suggestions.map((h) => (
              <li key={h.day}>
                <label className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                  <input type="checkbox" name="holiday" value={h.day} defaultChecked={!h.optional} />
                  <span><strong>{h.day.slice(0, 4) === today.slice(0, 4) ? br(h.day).slice(0, 5) : br(h.day)}</strong> {h.label}</span>
                </label>
              </li>
            ))}
          </ul>
          <div><button className={buttonClass}>Fechar nos feriados marcados</button></div>
        </form>
      )}
    </Card>
  );
}
