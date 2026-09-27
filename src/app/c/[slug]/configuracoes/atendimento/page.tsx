import { saveService } from "../actions";
import { Card, Field, Notice, buttonClass, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export default async function ServiceSettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/atendimento">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const { data: s } = await (await createClient()).from("client_settings").select("*").eq("client_id", client.id).maybeSingle();
  if (!s) return null;
  const t = (v: string) => String(v).slice(0, 5);

  return (
    <form action={saveService} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      <Notice message={aviso} />
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card title="Atendente virtual">
          <Field label="Nome da atendente (como a IA se apresenta)"><input name="assistant_name" defaultValue={s.assistant_name} maxLength={40} className={inputClass} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Não enviar mensagens automáticas a partir de"><input type="time" name="quiet_start" defaultValue={t(s.quiet_start)} className={inputClass} /></Field>
            <Field label="até"><input type="time" name="quiet_end" defaultValue={t(s.quiet_end)} className={inputClass} /></Field>
          </div>
          <p className="text-xs text-muted">Lembretes e follow-ups nunca saem nesse horário. Um lembrete que cairia de madrugada é enviado na noite anterior.</p>
        </Card>

        <Card title="Agenda" note="usada pela IA para oferecer horários">
          <fieldset className="flex flex-wrap gap-1.5">
            <legend className="mb-1 text-xs text-muted">Dias de atendimento</legend>
            {DAYS.map((d, i) => (
              <label key={d} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                <input type="checkbox" name="days" value={i} defaultChecked={(s.booking_days as number[]).includes(i)} /> {d}
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Abre às"><input type="time" name="booking_open" defaultValue={t(s.booking_open)} className={inputClass} /></Field>
            <Field label="Fecha às"><input type="time" name="booking_close" defaultValue={t(s.booking_close)} className={inputClass} /></Field>
            <Field label="Intervalo (min)"><input type="number" name="booking_step" min={5} max={240} defaultValue={s.booking_step} className={inputClass} /></Field>
            <Field label="Antecedência mínima (h)"><input type="number" name="booking_notice_hours" min={0} max={168} defaultValue={s.booking_notice_hours} className={inputClass} /></Field>
            <Field label="Agenda aberta por (dias)"><input type="number" name="booking_max_days" min={1} max={365} defaultValue={s.booking_max_days} className={inputClass} /></Field>
            <Field label="Cancelar sem custo até (h antes)"><input type="number" name="cancel_notice_hours" min={0} max={168} defaultValue={s.cancel_notice_hours} className={inputClass} /></Field>
            <Field label="Agenda abre na visão">
              <select name="agenda_view" defaultValue={s.agenda_view} className={inputClass}>
                <option value="dia">Dia</option><option value="semana">Semana</option><option value="grade">Grade</option><option value="mes">Mês</option><option value="profissionais">Profissionais</option>
              </select>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="weather_enabled" defaultChecked={s.weather_enabled} /> Mostrar a previsão do tempo no topo (usa a cidade da empresa)</label>
        </Card>

        <Card title="Sinal por Pix" note="sem intermediário: o dinheiro cai direto na sua conta">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="deposit_enabled" defaultChecked={s.deposit_enabled} /> Pedir sinal para confirmar o agendamento</label>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tipo"><select name="deposit_type" defaultValue={s.deposit_type} className={inputClass}><option value="pct">% do preço</option><option value="valor">Valor fixo (R$)</option></select></Field>
            <Field label="Valor"><input name="deposit_value" inputMode="decimal" defaultValue={String(s.deposit_value).replace(".", ",")} className={inputClass} /></Field>
            <Field label="Chave Pix" className="col-span-2"><input name="pix_key" defaultValue={s.pix_key ?? ""} placeholder="CNPJ, e-mail, celular ou chave aleatória" className={inputClass} /></Field>
            <Field label="Nome do recebedor"><input name="pix_name" defaultValue={s.pix_name ?? ""} maxLength={25} className={inputClass} /></Field>
            <Field label="Cidade do recebedor"><input name="pix_city" defaultValue={s.pix_city ?? ""} maxLength={15} className={inputClass} /></Field>
          </div>
        </Card>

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
  );
}
