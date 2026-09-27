import Link from "next/link";
import { Notice, PageHeader } from "@/components/ui";
import { TALK_REASON } from "@/lib/channels";
import { getClientBySlug, getUser } from "@/lib/data";
import { dailySummary } from "@/lib/daily-summary";
import { formatBRL, formatInt } from "@/lib/format";

const plural = (n: number, one: string, many: string) => `${formatInt(n)} ${n === 1 ? one : many}`;

// Prévia do e-mail que o dono recebe todo dia às 8h (o envio de verdade entra junto com o Resend).
export default async function Resumo({ params }: PageProps<"/c/[slug]/resumo">) {
  const { slug } = await params;
  const [client, user] = await Promise.all([getClientBySlug(slug), getUser()]);
  const d = await dailySummary(client.id);
  const s = d.summary;
  const day = new Date(d.day).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", timeZone: "America/Sao_Paulo" });

  return (
    <>
      <PageHeader title="E-mail das 8h" subtitle="Prévia do resumo que chega todo dia. Você não precisa abrir o painel para saber como foi o dia." />
      <Notice>O envio automático começa quando ligarmos o e-mail (Resend). Por enquanto, veja aqui como ele fica.</Notice>

      <article className="mx-auto mt-6 max-w-xl overflow-hidden rounded-2xl border border-line bg-card shadow-sm">
        <div className="border-b border-line px-6 py-3 text-xs text-muted">
          <p><strong>De:</strong> Naya.ia &lt;resumo@nayaia.ai&gt;</p>
          <p><strong>Para:</strong> {user.email}</p>
          <p><strong>Assunto:</strong> Ontem no {client.name}: {plural(s.conversations, "conversa", "conversas")}, {plural(s.booked, "agendamento", "agendamentos")}</p>
        </div>
        <div className="flex flex-col gap-5 px-6 py-6">
          <p className="font-display text-xl font-bold">Bom dia! ☀️</p>
          <p className="text-muted">Veja como foi <span className="capitalize">{day}</span> no {client.name}.</p>

          <div className="grid grid-cols-2 gap-3">
            {[
              ["Conversas", formatInt(s.conversations)],
              ["Agendamentos", formatInt(s.booked)],
              ["Vendas", s.sales ? `${formatInt(s.sales)} · ${formatBRL(s.revenue)}` : "0"],
              ["Resolvidas só pela IA", s.ai_only_rate === null ? "—" : `${Math.round(s.ai_only_rate * 100)}%`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-brand-soft px-4 py-3">
                <p className="text-xs text-brand">{k}</p>
                <p className="font-display text-lg font-bold">{v}</p>
              </div>
            ))}
          </div>

          {d.waiting.length > 0 && (
            <p className="rounded-xl bg-accent px-4 py-3 font-medium text-white">
              {d.waiting.length === 1 ? "1 pessoa espera" : `${d.waiting.length} pessoas esperam`} resposta sua.
            </p>
          )}
          {d.topAd && <p>📣 O anúncio <strong>“{d.topAd.name}”</strong> trouxe {plural(d.topAd.contacts, "contato", "contatos")} ontem.</p>}

          <div>
            <p className="mb-2 font-display font-semibold">Com quem falar hoje</p>
            {d.talk.length ? (
              <ul className="flex flex-col gap-1.5 text-sm">
                {d.talk.map((t) => <li key={t.contact_id}>• <strong>{t.contact_name}</strong>: {TALK_REASON[t.reason].toLowerCase()} ({t.detail})</li>)}
              </ul>
            ) : <p className="text-sm text-muted">Ninguém na lista hoje.</p>}
          </div>

          <Link href={`/c/${slug}/conversas`} className="self-start rounded-lg bg-brand px-5 py-2.5 font-medium text-white">Abrir a caixa de entrada</Link>
          <p className="border-t border-line pt-4 text-xs text-muted">Você recebe este e-mail porque é dono(a) do {client.name} no Naya.ia.</p>
        </div>
      </article>
    </>
  );
}
