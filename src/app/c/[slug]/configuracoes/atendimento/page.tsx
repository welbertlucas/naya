import { addTouchpoint, saveService, toggleTouchpoint } from "../actions";
import { CopyButton } from "@/components/copy-button";
import { Card, Field, Notice, buttonClass, inputClass } from "@/components/ui";
import { AgendaReadinessCard } from "@/components/agenda-readiness";
import { agendaReadiness } from "@/lib/agenda-ui";
import { loadReadinessInput } from "@/lib/agenda-readiness";
import { SpecialDatesCard, WeeklyHoursCard } from "@/components/agenda-horarios";
import { describeWeek, type ExceptionRow, type WeeklyRow } from "@/lib/schedule-rules";
import { todayIso } from "@/lib/booking";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const KIND: Record<string, string> = { canal: "Canal", pessoa: "Pessoa", ambiente: "Ambiente", servico: "Serviço" };

export default async function ServiceSettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/atendimento">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const today = todayIso();
  const [{ data: s }, { data: points }, readinessInput, { data: weeklyData }, { data: exData }] = await Promise.all([
    supabase.from("client_settings").select("*").eq("client_id", client.id).maybeSingle(),
    supabase.from("nps_touchpoints").select("id, name, kind, asks_professional, active").eq("client_id", client.id).order("sort"),
    loadReadinessInput(supabase, client.id),
    supabase.from("business_hours").select("weekday, is_open, open_time, close_time, book_from, book_until").eq("client_id", client.id),
    supabase.from("business_exceptions").select("id, day, kind, label, open_time, close_time, book_from, book_until").eq("client_id", client.id).gte("day", today).order("day"),
  ]);
  const weekly: WeeklyRow[] = (weeklyData ?? []).map((r) => ({ weekday: r.weekday, isOpen: r.is_open, open: r.open_time, close: r.close_time, bookFrom: r.book_from, bookUntil: r.book_until }));
  const exceptions = (exData ?? []).map((e) => ({ id: e.id as string, day: e.day as string, kind: e.kind as ExceptionRow["kind"], label: e.label as string | null, open: e.open_time as string | null, close: e.close_time as string | null, bookFrom: e.book_from as string | null, bookUntil: e.book_until as string | null }));
  const readiness = agendaReadiness(readinessInput);
  if (!s) return null;
  const t = (v: string) => String(v).slice(0, 5);
  const link = `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/agendar/${slug}`;

  return (
    <div className="flex flex-col gap-5">
    <form action={saveService} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      <Notice message={aviso} />
      <h2 className="font-display text-base font-semibold text-muted">Atendimento pela IA</h2>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card title="Atendente virtual">
          <Field label="Nome da atendente (como a IA se apresenta)"><input name="assistant_name" defaultValue={s.assistant_name} maxLength={40} className={inputClass} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Não enviar mensagens automáticas a partir de"><input type="time" name="quiet_start" defaultValue={t(s.quiet_start)} className={inputClass} /></Field>
            <Field label="até"><input type="time" name="quiet_end" defaultValue={t(s.quiet_end)} className={inputClass} /></Field>
          </div>
          <p className="text-xs text-muted">Lembretes e follow-ups nunca saem nesse horário. Um lembrete que cairia de madrugada é enviado na noite anterior.</p>
        </Card>

        <Card title="Cadastro do cliente" note="nome, WhatsApp e e-mail pedidos na conversa">
          <Field label="Quando pedir o nome">
            <select name="lead_name_at" defaultValue={s.lead_name_at ?? "segunda"} className={inputClass}>
              <option value="segunda">A partir da 2ª mensagem (recomendado)</option>
              <option value="primeira">Logo na 1ª mensagem</option>
              <option value="nunca">Não pedir</option>
            </select>
          </Field>
          <Field label="Quando exigir o WhatsApp">
            <select name="lead_phone_at" defaultValue={s.lead_phone_at ?? "agendar"} className={inputClass}>
              <option value="agendar">Antes de agendar ou falar com a equipe (recomendado)</option>
              <option value="sempre">Sempre, logo depois do nome</option>
              <option value="nunca">Não exigir</option>
            </select>
          </Field>
          <p className="text-xs text-muted">A pergunta do cliente fica guardada e é respondida assim que ele informa. Se ele não quiser passar o WhatsApp, a Naya segue tirando dúvidas, mas não agenda nem chama a equipe. No WhatsApp o número já vem sozinho.</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="lead_email_enabled" defaultChecked={s.lead_email_enabled ?? true} /> Pedir o e-mail logo no início (só de quem ainda não tem)</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="lead_email_required" defaultChecked={s.lead_email_required ?? false} /> Pedir o e-mail só na hora de agendar ou chamar a equipe</label>
          <p className="text-xs text-muted">Com o pedido ligado, a Naya chama o contato pelo nome e pede o e-mail na mesma mensagem (você personaliza o texto em Conversas → Respostas automáticas). O atendimento só continua depois de um e-mail válido. Quem já tem e-mail cadastrado nunca é perguntado. Marcando a segunda opção, o pedido não vem no início: só aparece quando o cliente quer agendar ou falar com a equipe, e trava só esses dois.</p>
        </Card>

      </div>

      <h2 id="agenda" className="scroll-mt-4 font-display text-base font-semibold text-muted">Agenda</h2>
      <AgendaReadinessCard slug={slug} readiness={readiness} />
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card title="Dias e horários" note="valem para a Agenda, para a Naya e para o agendamento online">
          {weekly.length > 0 ? (
            <>
              {/* Em uso, os horários por dia mandam. Os valores abaixo seguem no envio (resumo do funcionamento) para o salvamento não zerá-los. */}
              {(s.booking_days as number[]).map((d) => <input key={d} type="hidden" name="days" value={d} />)}
              <input type="hidden" name="booking_open" value={t(s.booking_open)} />
              <input type="hidden" name="booking_close" value={t(s.booking_close)} />
              <p className="rounded-lg bg-ground px-3 py-2 text-sm">
                <strong className="font-medium">Usando horários por dia:</strong> {describeWeek({ uniform: { days: s.booking_days as number[], open: t(s.booking_open), close: t(s.booking_close) }, weekly, exceptions: [] })}.{" "}
                <a href="#horarios-por-dia" className="text-accent hover:underline">Ajustar</a>
              </p>
            </>
          ) : (
            <>
              <fieldset className="flex flex-wrap gap-1.5">
                <legend className="mb-1 text-xs text-muted">Dias em que a empresa atende (sem nenhum marcado, usamos segunda a sábado)</legend>
                {DAYS.map((d, i) => (
                  <label key={d} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                    <input type="checkbox" name="days" value={i} defaultChecked={(s.booking_days as number[]).includes(i)} /> {d}
                  </label>
                ))}
              </fieldset>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Abre às"><input type="time" name="booking_open" defaultValue={t(s.booking_open)} className={inputClass} /></Field>
                <Field label="Fecha às"><input type="time" name="booking_close" defaultValue={t(s.booking_close)} className={inputClass} /></Field>
              </div>
              <p className="text-xs text-muted">O último horário oferecido é o que termina até o fechamento. Todos os dias marcados usam o mesmo expediente. Precisa de horário diferente no sábado, no domingo ou em feriados? Veja <a href="#horarios-por-dia" className="text-accent hover:underline">Horários por dia da semana</a> e <a href="#datas-especiais" className="text-accent hover:underline">Feriados e datas especiais</a>, mais abaixo.</p>
            </>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Oferecer horários a cada (min)"><input type="number" name="booking_step" min={5} max={240} defaultValue={s.booking_step} className={inputClass} /></Field>
            <Field label="Antecedência mínima (horas)"><input type="number" name="booking_notice_hours" min={0} max={168} defaultValue={s.booking_notice_hours} className={inputClass} /></Field>
            <Field label="Aceitar marcações até (dias à frente)"><input type="number" name="booking_max_days" min={1} max={365} defaultValue={s.booking_max_days} className={inputClass} /></Field>
          </div>
          <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-muted">
            <li><strong className="font-medium text-ink">A cada quantos minutos:</strong> de quanto em quanto tempo um horário é oferecido. Com 30, aparecem 09:00, 09:30, 10:00… Não é pausa nem intervalo entre atendimentos.</li>
            <li><strong className="font-medium text-ink">Antecedência mínima:</strong> com quantas horas de aviso, no mínimo, um horário pode ser marcado. Com 2, às 14h já não dá para marcar 15h.</li>
            <li><strong className="font-medium text-ink">Dias à frente:</strong> até quantos dias a partir de hoje a agenda aceita marcações.</li>
          </ul>
          <details className="rounded-lg border border-line px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium">Outros ajustes da Agenda</summary>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Cancelar sem custo até (horas antes)"><input type="number" name="cancel_notice_hours" min={0} max={168} defaultValue={s.cancel_notice_hours} className={inputClass} /></Field>
              <Field label="A Agenda abre na visão">
                <select name="agenda_view" defaultValue={s.agenda_view} className={inputClass}>
                  <option value="dia">Dia</option><option value="semana">Semana</option><option value="grade">Grade</option><option value="mes">Mês</option><option value="profissionais">Profissionais</option>
                </select>
              </Field>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" name="weather_enabled" defaultChecked={s.weather_enabled} /> Mostrar a previsão do tempo no topo (usa a cidade da empresa)</label>
          </details>
        </Card>

        <Card id="agendamento-online" className="scroll-mt-4" title="Agendamento online" note="página de agendamento e agendamento pelo chat">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="booking_enabled" defaultChecked={s.booking_enabled} /> Ligar a página de agendamento online</label>
          <p className="text-sm text-muted">Ligar ou desligar não muda a Agenda da equipe: ela agenda normalmente de qualquer jeito. Esta opção libera a página pública e o agendamento pelo chat. Usa os dias, horários, serviços e profissionais daqui. Quem escolhe um horário segura ele por 5 minutos enquanto preenche os dados, para ninguém marcar o mesmo.</p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="break-all rounded-lg bg-ground px-3 py-2 font-mono text-xs">{link}</span>
            <CopyButton text={link} />
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="booking_needs_approval" defaultChecked={s.booking_needs_approval ?? true} /> Só confirmar depois que a equipe aprovar</label>
          <p className="text-xs text-muted">Vale para a página, o WhatsApp e o site: o horário já fica reservado na hora (ninguém mais consegue marcar em cima), mas fica &quot;Aguardando aprovação&quot; na Agenda até alguém da equipe aprovar ou recusar. Desmarcado, a Naya confirma sozinha na hora.</p>
        </Card>

      </div>

      <h2 className="font-display text-base font-semibold text-muted">Avaliação</h2>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card title="Avaliação no Google" note="pedida depois de uma nota alta na pesquisa">
          <Field label="Link para avaliar a empresa no Google"><input name="google_review_url" defaultValue={s.google_review_url ?? ""} placeholder="https://g.page/r/.../review" className={inputClass} /></Field>
          <Field label="Convidar para avaliar quem der nota">
            <select name="review_min_score" defaultValue={s.review_min_score} className={inputClass}>
              <option value={10}>10</option><option value={9}>9 ou 10</option><option value={8}>8 a 10</option><option value={7}>7 a 10</option>
            </select>
          </Field>
          <p className="text-xs text-muted">No Google Meu Negócio: Perfil → Pedir avaliações → copie o link.</p>
        </Card>
      </div>
      <div><button className={buttonClass}>Salvar atendimento e agenda</button></div>
    </form>

    <WeeklyHoursCard slug={slug} weekly={weekly} exceptions={exceptions} today={today} uniform={{ days: s.booking_days as number[], open: t(s.booking_open), close: t(s.booking_close) }} />
    <SpecialDatesCard slug={slug} exceptions={exceptions} today={today} />

    <Card title="Pontos de contato da pesquisa de satisfação" note="cada um recebe uma nota na pesquisa">
      <ul className="flex flex-col divide-y divide-line">
        {(points ?? []).map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-2 py-2 text-sm">
            <span className={p.active ? "" : "text-muted line-through"}>
              {p.name} <span className="text-xs text-muted">· {KIND[p.kind] ?? p.kind}{p.asks_professional ? " · mostra o nome do profissional que atendeu" : ""}</span>
            </span>
            <form action={toggleTouchpoint}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={p.id} /><input type="hidden" name="active" value={p.active ? "0" : "1"} />
              <button className="text-xs text-muted hover:text-accent">{p.active ? "Desativar" : "Reativar"}</button>
            </form>
          </li>
        ))}
      </ul>
      <form action={addTouchpoint} className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_160px_auto]">
        <input type="hidden" name="slug" value={slug} />
        <input name="name" required maxLength={60} placeholder="Ex.: Café e água, Música ambiente" className={inputClass} />
        <select name="kind" className={inputClass}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className={buttonClass}>Incluir</button>
      </form>
      <p className="mt-2 text-xs text-muted">Na tela de Satisfação, os profissionais aparecem juntos numa linha, com a nota de cada um ao abrir.</p>
    </Card>
    </div>
  );
}
