import { addSummaryEmail, removeSummaryEmail, saveSummary } from "../actions";
import { DailySummaryPreview } from "@/components/daily-summary-preview";
import { Card, Empty, Field, Notice, buttonClass, inputClass } from "@/components/ui";
import { getClientBySlug, getUser } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export default async function SummarySettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/resumo">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const [client, user] = await Promise.all([getClientBySlug(slug), getUser()]);
  const supabase = await createClient();
  const [{ data: s }, { data: targets }] = await Promise.all([
    supabase.from("client_settings").select("summary_hour").eq("client_id", client.id).maybeSingle(),
    supabase.from("notification_targets").select("id, address, urgent").eq("client_id", client.id).eq("kind", "email").order("created_at"),
  ]);
  const hidden = <input type="hidden" name="slug" value={slug} />;

  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1fr_1.2fr]">
        <div className="flex flex-col gap-4">
          <Card title="Resumo diário por e-mail" note="o dono sabe como foi o dia sem abrir o painel">
            <p className="text-sm text-muted">Todo dia, no horário escolhido: conversas, agendamentos e novos contatos de ontem, quem espera resposta, qual anúncio trouxe mais contatos e com quem falar hoje.</p>
            <form action={saveSummary} className="flex items-end gap-3">
              {hidden}
              <Field label="Enviar às">
                <select name="summary_hour" defaultValue={s?.summary_hour ?? 8} className={inputClass}>
                  {[5, 6, 7, 8, 9, 10, 11, 12].map((h) => <option key={h} value={h}>{h}h</option>)}
                </select>
              </Field>
              <button className={buttonClass}>Salvar</button>
            </form>
          </Card>
          <Card title="Quem recebe">
            {targets?.length ? (
              <ul className="flex flex-col divide-y divide-line text-sm">
                {targets.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 py-2">
                    <span>{t.address}{t.urgent && <span className="ml-2 text-xs text-muted">· também recebe avisos urgentes</span>}</span>
                    <form action={removeSummaryEmail}>{hidden}<input type="hidden" name="id" value={t.id} /><button className="text-xs text-muted hover:text-bad">Remover</button></form>
                  </li>
                ))}
              </ul>
            ) : <Empty>Ninguém recebe ainda. Adicione o seu e-mail abaixo.</Empty>}
            <form action={addSummaryEmail} className="flex flex-col gap-2 sm:flex-row sm:items-end">
              {hidden}
              <Field label="E-mail" className="flex-1"><input name="email" type="email" required defaultValue={targets?.length ? "" : user.email ?? ""} className={inputClass} /></Field>
              <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" name="urgent" defaultChecked /> Avisos urgentes</label>
              <button className={buttonClass}>Adicionar</button>
            </form>
            <p className="text-xs text-muted">Avisos urgentes: cliente pedindo atendente humano ou nota baixa na pesquisa.</p>
          </Card>
          <Notice tone="warn">O envio automático começa quando ligarmos o serviço de e-mail. Por enquanto, veja ao lado como ele fica.</Notice>
        </div>
        <DailySummaryPreview clientId={client.id} clientName={client.name} slug={slug} to={targets?.[0]?.address ?? user.email ?? ""} />
      </div>
    </div>
  );
}
