import { saveOffering, saveProfessional } from "../actions";
import { Card, Field, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { formatBRL, plural } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

const KINDS: Record<string, string> = { servico: "Serviço", consulta: "Consulta", procedimento: "Procedimento", aula: "Aula", outro: "Outro" };
const brl = (v: number | null) => (v === null ? "" : String(v).replace(".", ","));

// Serviços e profissionais: a Naya usa para responder preços e duração e para oferecer horários.
export default async function Registry({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/cadastros">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [{ data: offerings }, { data: pros }, { data: links }] = await Promise.all([
    supabase.from("offerings").select("id, name, kind, description, duration_min, price, promo_price, promo_until, active").eq("client_id", client.id).order("sort").order("name"),
    supabase.from("professionals").select("id, name, role, active").eq("client_id", client.id).order("name"),
    supabase.from("professional_offerings").select("professional_id, offering_id").eq("client_id", client.id),
  ]);
  const hidden = <input type="hidden" name="slug" value={slug} />;
  const offeringForm = (o?: NonNullable<typeof offerings>[number]) => (
    <form action={saveOffering} className="grid grid-cols-2 gap-2 sm:grid-cols-6">
      {hidden}{o && <input type="hidden" name="id" value={o.id} />}
      <Field label="Nome" className="col-span-2 sm:col-span-3"><input name="name" required defaultValue={o?.name} className={inputClass} /></Field>
      <Field label="Tipo" className="sm:col-span-1"><select name="kind" defaultValue={o?.kind ?? "servico"} className={inputClass}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Duração (min)"><input name="duration_min" inputMode="numeric" defaultValue={o?.duration_min ?? 60} className={inputClass} /></Field>
      <Field label="Preço (R$)"><input name="price" inputMode="decimal" defaultValue={brl(o?.price ?? null)} placeholder="0 = grátis" className={inputClass} /></Field>
      <Field label="Preço promocional (R$)" className="sm:col-span-2"><input name="promo_price" inputMode="decimal" defaultValue={brl(o?.promo_price ?? null)} className={inputClass} /></Field>
      <Field label="Promoção até" className="sm:col-span-2"><input name="promo_until" type="date" defaultValue={o?.promo_until ?? ""} className={inputClass} /></Field>
      <Field label="Situação" className="sm:col-span-2"><select name="active" defaultValue={o?.active === false ? "off" : "on"} className={inputClass}><option value="on">Ativo</option><option value="off">Pausado</option></select></Field>
      <Field label="Descrição (a Naya usa para explicar o serviço)" className="col-span-2 sm:col-span-6"><input name="description" defaultValue={o?.description ?? ""} className={inputClass} /></Field>
      <div className="col-span-2 sm:col-span-6"><button className={o ? ghostButtonClass : buttonClass}>{o ? "Salvar" : "Adicionar serviço"}</button></div>
    </form>
  );

  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      <Card title="Serviços" note="a Naya responde preço, promoção e duração a partir daqui">
        <ul className="flex flex-col divide-y divide-line">
          {(offerings ?? []).map((o) => (
            <li key={o.id} className="flex flex-col gap-2 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <b className={o.active ? "" : "text-muted line-through"}>{o.name}</b>
                <span className="text-sm text-muted">{KINDS[o.kind] ?? o.kind} · {o.duration_min ?? "—"} min · {o.price === null ? "sob consulta" : Number(o.price) === 0 ? "grátis" : formatBRL(Number(o.price))}</span>
                {o.promo_price !== null && <Pill tone="brand">promoção {formatBRL(Number(o.promo_price))}</Pill>}
              </div>
              <details><summary className="cursor-pointer text-sm text-accent">Editar</summary><div className="mt-2">{offeringForm(o)}</div></details>
            </li>
          ))}
          {(offerings ?? []).length === 0 && <li className="py-3 text-sm text-muted">Nenhum serviço ainda.</li>}
        </ul>
        <div className="border-t border-line pt-4">{offeringForm()}</div>
      </Card>

      <Card title="Profissionais" note="quem atende; a agenda e a Naya oferecem horários de cada um">
        <ul className="flex flex-col divide-y divide-line">
          {(pros ?? []).map((p) => {
            const mine = new Set((links ?? []).filter((l) => l.professional_id === p.id).map((l) => l.offering_id));
            return (
              <li key={p.id} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b className={p.active ? "" : "text-muted line-through"}>{p.name}</b>
                  {p.role && <span className="text-sm text-muted">{p.role}</span>}
                  <span className="text-xs text-muted">· {mine.size ? `${mine.size} ${plural(mine.size, "serviço", "serviços")}` : "faz todos os serviços"}</span>
                </div>
                <details>
                  <summary className="cursor-pointer text-sm text-accent">Editar</summary>
                  <form action={saveProfessional} className="mt-2 flex flex-col gap-2">
                    {hidden}<input type="hidden" name="id" value={p.id} />
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <Field label="Nome"><input name="name" required defaultValue={p.name} className={inputClass} /></Field>
                      <Field label="Função"><input name="role" defaultValue={p.role ?? ""} placeholder="Ex.: Esteticista" className={inputClass} /></Field>
                      <Field label="Situação"><select name="active" defaultValue={p.active ? "on" : "off"} className={inputClass}><option value="on">Atendendo</option><option value="off">Pausado</option></select></Field>
                    </div>
                    <fieldset className="flex flex-wrap gap-1.5">
                      <legend className="mb-1 text-xs text-muted">Serviços que faz (nenhum marcado = todos)</legend>
                      {(offerings ?? []).filter((o) => o.active).map((o) => (
                        <label key={o.id} className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                          <input type="checkbox" name="offerings" value={o.id} defaultChecked={mine.has(o.id)} /> {o.name}
                        </label>
                      ))}
                    </fieldset>
                    <button className={`${ghostButtonClass} self-start`}>Salvar</button>
                  </form>
                </details>
              </li>
            );
          })}
        </ul>
        <form action={saveProfessional} className="grid grid-cols-1 gap-2 border-t border-line pt-4 sm:grid-cols-[1fr_1fr_auto]">
          {hidden}
          <input name="name" required placeholder="Nome" className={inputClass} />
          <input name="role" placeholder="Função (ex.: Massoterapeuta)" className={inputClass} />
          <button className={buttonClass}>Adicionar profissional</button>
        </form>
      </Card>
    </div>
  );
}
