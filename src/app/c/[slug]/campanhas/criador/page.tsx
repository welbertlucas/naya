import Link from "next/link";
import { createCampaign } from "./actions";
import { Card, Notice, Pill, buttonClass, inputClass } from "@/components/ui";
import { CAMPAIGN_STATUS } from "@/lib/campaigns";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const STEPS = ["Legenda e copy", "Arte", "Para quem", "Disparo"];
const EMAIL_STEPS = ["Template do e-mail", "Para quem", "Disparo"]; // a campanha de e-mail não tem arte: o e-mail vem do template

// Criador de campanhas: lista das campanhas e o botão para começar uma nova.
export default async function CampaignBuilderPage({ params, searchParams }: PageProps<"/c/[slug]/campanhas/criador">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const { data: list } = await supabase.from("campaigns").select("id, name, status, recipients, scheduled_for, queued_at, created_by_name, created_at, channel").eq("client_id", client.id).order("created_at", { ascending: false }).limit(100);
  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      <Card title="Nova campanha">
        <div className="group/canal">
        <form action={createCampaign} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <input type="hidden" name="slug" value={slug} />
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="font-medium">Nome da campanha (só a equipe vê)</span>
            <input name="name" required maxLength={120} placeholder="Ex.: Dia das Mães, Volta de quem sumiu" className={inputClass} />
          </label>
          <fieldset className="flex items-center gap-4 text-sm">
            <legend className="sr-only">Canal</legend>
            <label className="flex items-center gap-1.5"><input type="radio" name="channel" value="whatsapp" defaultChecked /> WhatsApp</label>
            <label className="flex items-center gap-1.5"><input type="radio" name="channel" value="email" /> E-mail</label>
          </fieldset>
          <button className={buttonClass}>Começar</button>
        </form>
        {/* Os passos mostrados seguem o canal escolhido acima (sem JavaScript): WhatsApp tem 4; E-mail tem 3, sem arte. */}
        <ol data-passos="whatsapp" className="mt-4 grid grid-cols-2 gap-2 text-xs text-muted sm:grid-cols-4 group-has-[input[value=email]:checked]/canal:hidden">
          {STEPS.map((s, i) => <li key={s} className="rounded-lg bg-ground px-3 py-2"><b className="text-accent">{i + 1}.</b> {s}</li>)}
        </ol>
        <ol data-passos="email" className="mt-4 hidden grid-cols-2 gap-2 text-xs text-muted sm:grid-cols-3 group-has-[input[value=email]:checked]/canal:grid">
          {EMAIL_STEPS.map((s, i) => <li key={s} className="rounded-lg bg-ground px-3 py-2"><b className="text-accent">{i + 1}.</b> {s}</li>)}
        </ol>
        </div>
      </Card>
      <Card title="Suas campanhas" note={`${(list ?? []).length} ${plural((list ?? []).length, "campanha", "campanhas")}`}>
        {(list ?? []).length ? (
          <ul className="flex flex-col divide-y divide-line">
            {(list ?? []).map((c) => (
              <li key={c.id}>
                <Link href={`/c/${slug}/campanhas/criador/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:text-accent">
                  <span className="flex flex-col">
                    <span className="font-medium">{c.name}</span>
                    <span className="text-xs text-muted">
                      {c.channel === "email" ? "E-mail · " : ""}{c.created_by_name} · criada {when(c.created_at)}
                      {c.status === "agendada" && c.scheduled_for ? ` · envio ${when(c.scheduled_for)}` : ""}
                      {c.recipients ? ` · ${c.recipients} ${plural(c.recipients, "contato", "contatos")}` : ""}
                    </span>
                  </span>
                  <Pill tone={CAMPAIGN_STATUS[c.status]?.tone ?? "muted"}>{CAMPAIGN_STATUS[c.status]?.label ?? c.status}</Pill>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Nenhuma campanha ainda. Dê um nome acima e clique em Começar.</p>}
      </Card>
    </div>
  );
}
