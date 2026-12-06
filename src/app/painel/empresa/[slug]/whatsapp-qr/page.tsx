import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setBulkLimit } from "./actions";
import { signOut } from "@/app/login/actions";
import { Card, Logo, Notice, Pill, buttonClass, inputClass } from "@/components/ui";
import { BULK_DAILY_DEFAULT, BULK_PER_RUN } from "@/lib/bulk-send-rules";
import { isStaff } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "WhatsApp por QR da empresa · Painel Naya" };

// F60 (decisão do dono, 06/12/2026): limite por dia de envio em massa (campanhas e Radar) em cada número de WhatsApp por QR. Só a equipe Naya muda.
export default async function WhatsappQrEmpresa({ params, searchParams }: PageProps<"/painel/empresa/[slug]/whatsapp-qr">) {
  const { slug } = await params;
  const sp = await searchParams;
  if (!(await isStaff())) redirect("/painel");
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, name, slug, timezone").eq("slug", slug).maybeSingle();
  if (!client) notFound();
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: (client.timezone as string | null) ?? "America/Sao_Paulo" }).format(new Date());
  const [{ data: channels }, { data: limits }, { data: slots }] = await Promise.all([
    supabase.from("channels").select("id, name, status").eq("client_id", client.id).eq("kind", "whatsapp_gateway").order("name"),
    supabase.from("channel_bulk_limits").select("channel_id, daily_limit, updated_at, updated_by_name").eq("client_id", client.id),
    supabase.from("bulk_send_slots").select("channel_id").eq("client_id", client.id).eq("local_day", today),
  ]);

  return (
    <div className="min-h-screen bg-ground">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3"><Logo /><span className="hidden rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent-ink sm:inline">Equipe Naya</span></div>
          <form action={signOut}><button className="text-sm text-muted hover:text-bad">Sair</button></form>
        </div>
      </header>
      <main className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6 sm:px-6">
        <Link href="/painel" className="text-sm text-accent">← Painel Naya</Link>
        <h1 className="font-display text-2xl font-semibold">WhatsApp por QR de {client.name}</h1>
        <Notice message={typeof sp.aviso === "string" ? sp.aviso : undefined} />
        <p className="text-sm text-muted">
          Campanhas e mensagens do Radar que saem por um número de WhatsApp por QR respeitam um limite por dia (padrão {BULK_DAILY_DEFAULT}) e saem no máximo {BULK_PER_RUN} a cada 5 minutos, para proteger o número de bloqueio.
          O que passa do limite sai no dia seguinte. Respostas de atendimento, lembretes, confirmações, Máquinas e pesquisas não contam. Zero pausa o envio em massa do número.
        </p>
        {!(channels ?? []).length && <Card title="Nenhum número"><p className="text-sm text-muted">Esta empresa não tem WhatsApp por QR.</p></Card>}
        {(channels ?? []).map((ch) => {
          const l = (limits ?? []).find((x) => x.channel_id === ch.id);
          const limit = (l?.daily_limit as number | undefined) ?? BULK_DAILY_DEFAULT;
          const used = (slots ?? []).filter((s) => s.channel_id === ch.id).length;
          return (
            <Card key={ch.id} title={ch.name as string} note={l ? `alterado por ${l.updated_by_name ?? "—"}` : "limite padrão"}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Pill tone={ch.status === "conectado" ? "ok" : "muted"}>{ch.status === "conectado" ? "Conectado" : "Desconectado"}</Pill>
                <span>Hoje: <b>{used}</b> de {limit} mensagens de campanha</span>
              </div>
              <form action={setBulkLimit.bind(null, client.slug as string)} className="mt-3 flex flex-wrap items-end gap-2">
                <input type="hidden" name="canal" value={ch.id as string} />
                <label className="flex flex-col gap-1 text-sm">Limite por dia
                  <input name="limite" type="number" min={0} max={1000} defaultValue={limit} required className={`${inputClass} w-32`} />
                </label>
                <button className={buttonClass}>Salvar</button>
              </form>
            </Card>
          );
        })}
      </main>
    </div>
  );
}
