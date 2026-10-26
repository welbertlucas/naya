import { addBankModalities, addClassSessions, confirmClassSchedule, removeClassSession, removeModality, saveClassSession, saveModality } from "../actions";
import { BankPicker, DaysPicker } from "@/components/modalidades-client";
import { Card, Field, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { MODALITY_BANK } from "@/lib/modalities";
import { type CompanyModality, loadModalities } from "@/lib/modalities-data";
import { type ClassSession, loadClassSchedule } from "@/lib/class-schedule-data";
import { daysSince, dayLabel, fmtTime, isStale, STALE_DAYS, WEEK_ORDER } from "@/lib/class-schedule";

const firstLine = (t: string) => (t.length > 90 ? `${t.slice(0, 87)}…` : t);

// Modalidades: o que a empresa oferece e o texto que a Naya usa para descrever cada uma. Começa das sugestões, mas todo campo é editável e a empresa cria as suas.
export default async function Modalities({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/modalidades">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const [{ available, rows }, schedule] = await Promise.all([loadModalities(client.id), loadClassSchedule(client.id)]);
  const t5 = (v: string) => String(v).slice(0, 5);
  const byModality = (id: string) => schedule.sessions.filter((x) => x.modality_id === id);
  const stale = isStale(schedule.confirmedAt);
  const hidden = <input type="hidden" name="slug" value={slug} />;
  const have = new Set(rows.map((r) => r.bank_key).filter(Boolean));
  const names = new Set(rows.map((r) => r.name.trim().toLowerCase()));
  const items = MODALITY_BANK.filter((m) => !have.has(m.key) && !names.has(m.name.trim().toLowerCase())).map((m) => ({ key: m.key, name: m.name, aliases: m.aliases, hint: firstLine(m.what_is), care: !!m.care }));

  const fields = (m?: CompanyModality) => (
    <>
      <Field label="Nome" className="sm:col-span-2"><input name="name" required minLength={2} maxLength={80} defaultValue={m?.name} className={inputClass} /></Field>
      <Field label="O que é" className="sm:col-span-2"><textarea name="what_is" rows={2} maxLength={600} defaultValue={m?.what_is ?? ""} className={inputClass} /></Field>
      <Field label="Para que serve" className="sm:col-span-2"><textarea name="purpose" rows={2} maxLength={600} defaultValue={m?.purpose ?? ""} className={inputClass} /></Field>
      <Field label="Benefícios (sem prometer resultado)" className="sm:col-span-2"><textarea name="benefits" rows={2} maxLength={600} defaultValue={m?.benefits ?? ""} className={inputClass} /></Field>
      <Field label="Cuidado que a Naya segue (opcional)" className="sm:col-span-2"><textarea name="care_note" rows={2} maxLength={600} defaultValue={m?.care_note ?? ""} placeholder="Ex.: recomenda-se liberação de profissional de saúde; a Naya encaminha para a equipe." className={inputClass} /></Field>
      <Field label="Público ou nível (opcional)"><input name="audience" maxLength={200} defaultValue={m?.audience ?? ""} placeholder="Ex.: todos os níveis, a partir de 12 anos" className={inputClass} /></Field>
      {m && <Field label="Situação"><select name="active" defaultValue={m.active ? "on" : "off"} className={inputClass}><option value="on">Ativa (a Naya usa)</option><option value="off">Pausada (a Naya não usa)</option></select></Field>}
    </>
  );


  const sessionsBlock = (m: CompanyModality) => {
    const mine = byModality(m.id);
    return (
      <div className="flex flex-col gap-3 border-t border-line pt-3">
        <h3 className="text-sm font-semibold">Dias e horários das aulas</h3>
        {mine.length === 0 && <p className="text-sm text-muted">Nenhum horário ainda. A Naya só informa dias e horários depois que você cadastrar aqui.</p>}
        <ul className="flex flex-col gap-2">
          {mine.map((x: ClassSession) => (
            <li key={x.id} className="rounded-lg border border-line p-2.5">
              <form action={saveClassSession} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[7rem_6rem_6rem_1fr_auto_auto]">
                {hidden}<input type="hidden" name="id" value={x.id} />
                <span className="col-span-2 text-sm font-medium sm:col-span-1">{dayLabel(x.weekday)}{!x.active && <span className="ml-1 text-xs text-muted">(pausada)</span>}</span>
                <Field label="Início"><input type="time" name="start" defaultValue={t5(x.start_time)} required className={inputClass} /></Field>
                <Field label="Fim"><input type="time" name="end" defaultValue={t5(x.end_time)} required className={inputClass} /></Field>
                <Field label="Instrutor (opcional)"><input name="instructor" maxLength={80} defaultValue={x.instructor ?? ""} className={inputClass} /></Field>
                <Field label="Situação"><select name="active" defaultValue={x.active ? "on" : "off"} className={inputClass}><option value="on">Ativa</option><option value="off">Pausada</option></select></Field>
                <input type="hidden" name="note" value={x.note ?? ""} />
                <button className={ghostButtonClass}>Salvar</button>
              </form>
              <form action={removeClassSession} className="mt-1">{hidden}<input type="hidden" name="id" value={x.id} /><button className="text-xs text-muted hover:text-bad">Remover este horário</button></form>
            </li>
          ))}
        </ul>
        <form action={addClassSessions} className="flex flex-col gap-3 rounded-lg bg-ground p-3">
          {hidden}<input type="hidden" name="modality_id" value={m.id} />
          <p className="text-sm font-medium">Adicionar horário</p>
          <DaysPicker idPrefix={m.id} />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Início"><input type="time" name="start" required className={inputClass} /></Field>
            <Field label="Fim"><input type="time" name="end" required className={inputClass} /></Field>
            <Field label="Instrutor (opcional)" className="col-span-2"><input name="instructor" maxLength={80} className={inputClass} /></Field>
          </div>
          <div><button className={buttonClass}>Adicionar à grade</button></div>
        </form>
      </div>
    );
  };

  if (!available) {
    return <div className="flex flex-col gap-5"><Notice message={aviso} /><Card title="Modalidades"><p className="text-sm text-muted">As modalidades ainda não estão disponíveis neste ambiente. Elas aparecem aqui assim que forem liberadas.</p></Card></div>;
  }
  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      {schedule.available && rows.length > 0 && (
        <Card title="Grade da semana" note="é o que a Naya informa sobre dias e horários das aulas">
          {schedule.sessions.length === 0 ? <p className="text-sm text-muted">Ainda não há horários. Abra uma modalidade abaixo e use “Dias e horários das aulas”.</p> : (
            <dl className="flex flex-col divide-y divide-line text-sm">
              {WEEK_ORDER.map((d) => {
                const day = schedule.sessions.filter((x) => x.weekday === d && x.active).sort((a, b) => a.start_time.localeCompare(b.start_time));
                return (
                  <div key={d} className="grid gap-1 py-2 sm:grid-cols-[7rem_1fr]">
                    <dt className="font-medium">{dayLabel(d)}</dt>
                    <dd className="text-muted">{day.length ? day.map((x) => `${fmtTime(x.start_time)} ${rows.find((r) => r.id === x.modality_id)?.name ?? ""}`).join(" · ") : "sem aula"}</dd>
                  </div>
                );
              })}
            </dl>
          )}
          <div className={`flex flex-wrap items-center gap-3 rounded-lg px-3 py-2 text-sm ${stale ? "bg-warn-soft" : "bg-ground"}`}>
            <span>
              {schedule.confirmedAt
                ? stale ? `A grade foi confirmada há ${daysSince(schedule.confirmedAt)} dias (mais de ${STALE_DAYS}). A Naya avisa o cliente para confirmar na recepção.` : `Grade confirmada há ${daysSince(schedule.confirmedAt)} dia${daysSince(schedule.confirmedAt) === 1 ? "" : "s"}.`
                : "A grade ainda não foi confirmada. A Naya avisa o cliente para confirmar na recepção."}
            </span>
            <form action={confirmClassSchedule}>{hidden}<button className={buttonClass}>Confirmar que a grade está atualizada</button></form>
          </div>
        </Card>
      )}
      <Card title="Suas modalidades" note="a Naya usa estes textos para explicar cada aula ou atividade">
        {rows.length === 0 && <p className="text-sm text-muted">Você ainda não tem modalidades. Escolha entre as sugestões abaixo ou crie uma própria.</p>}
        <ul className="flex flex-col gap-2">
          {rows.map((m) => (
            <li key={m.id} className="rounded-lg border border-line">
              <details>
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <strong className="font-medium">{m.name}</strong>
                  {!m.active && <Pill tone="muted">Pausada</Pill>}
                  {m.care_note && <Pill tone="warn">Com cuidado</Pill>}
                  {!m.bank_key && <Pill tone="muted">Própria</Pill>}
                  <span className="text-xs text-muted">Editar</span>
                </summary>
                <div className="flex flex-col gap-3 border-t border-line p-3">
                  <form action={saveModality} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {hidden}<input type="hidden" name="id" value={m.id} />
                    {fields(m)}
                    <div className="sm:col-span-2"><button className={buttonClass}>Salvar</button></div>
                  </form>
                  {schedule.available && sessionsBlock(m)}
                  <form action={removeModality} className="border-t border-line pt-3">
                    {hidden}<input type="hidden" name="id" value={m.id} />
                    <button className={ghostButtonClass}>Remover esta modalidade</button>
                    <span className="ml-2 text-xs text-muted">Remove só da sua lista; dá para adicionar de novo pelas sugestões.</span>
                  </form>
                </div>
              </details>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Adicionar das sugestões" note="o texto é copiado para a sua empresa e você edita como quiser">
        {items.length === 0 ? <p className="text-sm text-muted">Você já adicionou todas as sugestões.</p> : (
          <>
            <BankPicker items={items} formId="form-banco" />
            <form id="form-banco" action={addBankModalities}>{hidden}<button className={buttonClass}>Adicionar as marcadas</button></form>
          </>
        )}
      </Card>

      <Card title="Criar uma modalidade própria" note="para o que não está nas sugestões">
        <form action={saveModality} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {hidden}
          {fields()}
          <div className="sm:col-span-2"><button className={buttonClass}>Criar modalidade</button></div>
        </form>
      </Card>
    </div>
  );
}
