import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChatWindow } from "@/components/site-chat";
import { Logo } from "@/components/ui";
import { formatBRL } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/admin";

// Demonstração ao vivo: o site de uma empresa fictícia (a empresa de exemplo) com o chat da Naya de verdade ao lado.
// Serviços e preços vêm do banco da empresa de exemplo, os mesmos que a Naya usa para responder.
// Proteções de custo de sempre: limite por visitante por minuto e teto diário de IA da empresa.

export const metadata: Metadata = {
  title: "Demonstração ao vivo · Naya.ia",
  description: "Converse com a Naya como se fosse um cliente de uma clínica de estética fictícia.",
};

export const revalidate = 600; // serviços e promoções atualizados a cada 10 minutos

const TRY = ["Quanto custa a limpeza de pele?", "Vocês têm alguma promoção?", "Quero agendar uma avaliação", "Do you speak English?"];

export default async function Demo() {
  const db = createAdminClient();
  const { data: client } = await db.from("clients").select("id, slug, name, city").eq("demo", true).order("created_at").limit(1).maybeSingle();
  if (!client) notFound();
  const [{ data: channels }, { data: offerings }, { data: cs }] = await Promise.all([
    db.from("channels").select("id, external_id, settings").eq("client_id", client.id).eq("kind", "site").eq("status", "conectado").eq("active", true),
    db.from("offerings").select("id, name, description, duration_min, price, promo_price, promo_until").eq("client_id", client.id).eq("active", true).order("sort").limit(8),
    db.from("client_settings").select("assistant_name").eq("client_id", client.id).maybeSingle(),
  ]);
  // Chat do site ligado de verdade em Canais, senão o canal de exemplo.
  const channel = channels?.find((c) => c.external_id?.startsWith("site-")) ?? channels?.[0];
  if (!channel) notFound();
  const color = (channel.settings as { color?: string } | null)?.color ?? "#6d4aff";
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="min-h-dvh bg-ground">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3 sm:px-8">
        <Link href="/" aria-label="Naya.ia"><Logo /></Link>
        <p className="text-sm text-muted"><span className="mr-2 rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent">Ao vivo</span>Empresa fictícia. Converse com a Naya como se fosse um cliente.</p>
      </div>

      <main className="mx-auto grid max-w-6xl gap-8 px-4 py-8 sm:px-8 lg:grid-cols-[1fr_400px]">
        <div className="flex flex-col gap-8">
          <section className="flex flex-col gap-3 rounded-2xl p-8 text-white" style={{ background: color }}>
            <p className="text-sm font-medium opacity-80">Estética e bem-estar{client.city ? ` · ${client.city}` : ""}</p>
            <h1 className="font-display text-4xl font-bold">{client.name}</h1>
            <p className="max-w-lg opacity-90">Cuidados com a pele e o corpo, com hora marcada. Tire dúvidas e agende pelo chat: a {cs?.assistant_name ?? "Naya"} responde na hora.</p>
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="font-display text-xl font-semibold">Serviços</h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {(offerings ?? []).map((o) => {
                const promo = o.promo_price !== null && (!o.promo_until || o.promo_until >= today);
                return (
                  <li key={o.id} className="flex flex-col gap-1 rounded-xl border border-line bg-surface p-4">
                    <span className="flex items-baseline justify-between gap-2">
                      <strong>{o.name}</strong>
                      <span className="shrink-0 text-sm">
                        {promo && <s className="mr-1 text-muted">{formatBRL(Number(o.price))}</s>}
                        <b className={promo ? "text-ok" : ""}>{Number(promo ? o.promo_price : o.price) === 0 ? "Grátis" : formatBRL(Number(promo ? o.promo_price : o.price))}</b>
                      </span>
                    </span>
                    {o.description && <span className="text-sm text-muted">{o.description}</span>}
                    {o.duration_min && <span className="text-xs text-muted">{o.duration_min} min</span>}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="flex flex-col gap-2 rounded-2xl border border-dashed border-line p-5">
            <h2 className="font-semibold">Experimente perguntar</h2>
            <ul className="flex flex-wrap gap-2">{TRY.map((t) => <li key={t} className="rounded-lg bg-surface px-3 py-1.5 text-sm">“{t}”</li>)}</ul>
            <p className="text-sm text-muted">Ela também entende o menu com números e passa para a equipe quando não sabe. Na sua empresa, a Naya atende assim no WhatsApp, Instagram, Telegram e no seu site.</p>
          </section>
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <div className="h-[600px] max-h-[calc(100dvh-3rem)] overflow-hidden rounded-2xl border border-line bg-surface shadow-lg">
            <ChatWindow channelId={channel.id} company={client.name} assistant={cs?.assistant_name ?? "Naya"} color={color} title={null} prechat={!!(channel.settings as { prechat?: boolean } | null)?.prechat} />
          </div>
        </aside>
      </main>
    </div>
  );
}
