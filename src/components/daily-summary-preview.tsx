import Link from "next/link";
import { TALK_REASON } from "@/lib/channels";
import { dailySummary } from "@/lib/daily-summary";
import { formatBRL, formatInt } from "@/lib/format";

const plural = (n: number, one: string, many: string) => `${formatInt(n)} ${n === 1 ? one : many}`;

// Prévia do e-mail do resumo diário (o envio de verdade usa o mesmo conteúdo).
export async function DailySummaryPreview({ clientId, clientName, slug, to }: { clientId: string; clientName: string; slug: string; to: string }) {
  const client = { name: clientName };
  const user = { email: to };
  const d = await dailySummary(clientId);
  const s = d.summary;
  const day = new Date(d.day).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", timeZone: "America/Sao_Paulo" });
  return (
    <article className="max-w-xl overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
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
            <div key={k} className="rounded-xl bg-accent-soft px-4 py-3">
              <p className="text-xs text-accent">{k}</p>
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

        <Link href={`/c/${slug}/conversas`} className="self-start rounded-lg bg-accent px-5 py-2.5 font-medium text-white">Abrir a caixa de entrada</Link>
        <p className="border-t border-line pt-4 text-xs text-muted">Você recebe este e-mail porque é dono(a) do {client.name} no Naya.ia.</p>
      </div>
    </article>
  );
}
