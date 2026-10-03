import Link from "next/link";
import { NpsReply } from "@/components/nps-reply";
import { CheckIcon, Empty } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import { formatDay } from "@/lib/format";
import { npsCategory, REPLY_CHANNEL_LABEL, suggestedReply } from "@/lib/nps";
import { loadReplyOptions } from "@/lib/nps-reply-data";
import { createClient } from "@/lib/supabase/server";

const CAT = {
  promotor: { label: "Promotor", className: "bg-ok-soft text-ok" },
  passivo: { label: "Passivo", className: "bg-warn-soft text-warn" },
  detrator: { label: "Detrator", className: "bg-bad-soft text-bad" },
};
export const NPS_PAGE_SIZE = 15;
export const NPS_RETORNO = [
  { key: "todas", label: "Todas" },
  { key: "sem", label: "Sem retorno" },
  { key: "respondida", label: "Respondidas" },
];

// Avaliações do NPS tradicional (nps_responses): lista paginada com o retorno da equipe. Qualquer nota pode ser
// respondida (inclusive promotores) e as já respondidas mostram o que foi enviado. Era o bloco "Últimas
// avaliações" da Visão geral.
export async function NpsTradicional({ slug, clientId, clientName, retorno, pagina, hrefFor }: {
  slug: string; clientId: string; clientName: string; retorno: string; pagina: number;
  hrefFor: (p: Record<string, string | null>) => string;
}) {
  const supabase = await createClient();
  let q = supabase.from("nps_responses")
    .select("id, score, comment, channel, created_at, contact_id, conversation_id, reply_text, reply_channel, replied_at, replied_by_name, contacts:contacts!nps_responses_contact_id_fkey(name, phone, email, opted_out_at), professionals:professionals!nps_responses_professional_id_fkey(name)", { count: "exact" })
    .eq("client_id", clientId);
  if (retorno === "sem") q = q.is("replied_at", null);
  if (retorno === "respondida") q = q.not("replied_at", "is", null);
  const [{ data: rows, count }, { data: me }] = await Promise.all([
    q.order("created_at", { ascending: false }).range((pagina - 1) * NPS_PAGE_SIZE, pagina * NPS_PAGE_SIZE - 1),
    supabase.rpc("my_name", { target: clientId }),
  ]);
  const options = await loadReplyOptions(clientId, (rows ?? []).filter((r) => !r.replied_at).map((r) => {
    const c = r.contacts as unknown as { phone: string | null; opted_out_at: string | null } | null;
    return { key: r.id, conversationId: r.conversation_id, phone: c?.phone ?? null, optOut: !!c?.opted_out_at };
  }));
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / NPS_PAGE_SIZE));
  const back = `nps/respostas?${new URLSearchParams({ status: "nps", ...(retorno !== "todas" && { retorno }), ...(pagina > 1 && { pagina: String(pagina) }) })}`;

  return (
    <>
      <nav className="flex flex-wrap gap-2 text-sm" aria-label="Retorno">
        {NPS_RETORNO.map((t) => {
          const on = t.key === retorno;
          return <Link key={t.key} href={hrefFor({ status: "nps", retorno: t.key === "todas" ? null : t.key })} aria-current={on ? "page" : undefined} className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${on ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface text-muted hover:text-ink"}`}>{t.label}</Link>;
        })}
      </nav>
      {(rows ?? []).length === 0 ? <Empty>{retorno === "sem" ? "Nenhuma avaliação sem retorno." : retorno === "respondida" ? "Nenhuma avaliação respondida ainda." : "Nenhuma avaliação do NPS ainda."}</Empty> : (
        <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-surface px-4">
          {(rows ?? []).map((row) => {
            const c = CAT[npsCategory(row.score)];
            const contact = row.contacts as unknown as { name: string | null; phone: string | null; email: string | null; opted_out_at: string | null } | null;
            const pro = (row.professionals as unknown as { name: string } | null)?.name;
            return (
              <li key={row.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <Link href={`/c/${slug}/nps/respostas/avaliacao/${row.id}`} className="font-medium hover:underline">{contact?.name ?? "Cliente"}</Link>
                  <span className="text-xs text-muted"> · {CHANNEL_LABEL[row.channel ?? ""] ?? "outro canal"}{pro ? ` · ${pro}` : ""} · {formatDay(row.created_at)} · <Link href={`/c/${slug}/nps/respostas/avaliacao/${row.id}`} className="text-accent hover:underline">ver detalhes</Link></span>
                  {row.comment && <p className="text-sm text-muted">“{row.comment}”</p>}
                  <div className="mt-2">
                    {row.replied_at ? (
                      <p className="flex items-start gap-1.5 rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">
                        <span className="mt-0.5 shrink-0"><CheckIcon size={12} /></span>
                        <span>
                          Respondido por {row.replied_by_name ?? "equipe"} {REPLY_CHANNEL_LABEL[row.reply_channel ?? ""] ?? "pelo canal da conversa"} em {formatDay(row.replied_at)}
                          {row.reply_text && <span className="mt-0.5 block text-muted">“{row.reply_text}”</span>}
                        </span>
                      </p>
                    ) : (
                      <NpsReply
                        slug={slug}
                        surveyId={row.id}
                        back={back}
                        suggestion={suggestedReply({ score: row.score, name: contact?.name ?? null, company: clientName, attendant: (me as string | null) ?? null })}
                        options={options.get(row.id)!}
                        email={contact?.email ?? null}
                        company={clientName}
                      />
                    )}
                  </div>
                </div>
                <span className={`self-start whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${c.className}`}>{row.score} · {c.label}</span>
              </li>
            );
          })}
        </ul>
      )}
      {total > 0 && (
        <nav className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted" aria-label="Paginação">
          <span>{total === 1 ? "1 avaliação" : `${total} avaliações`} · página {pagina} de {pages}</span>
          <div className="flex gap-2">
            {pagina > 1 ? <Link href={hrefFor({ status: "nps", retorno: retorno === "todas" ? null : retorno, pagina: pagina > 2 ? String(pagina - 1) : null })} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-ground">← Anterior</Link> : null}
            {pagina < pages ? <Link href={hrefFor({ status: "nps", retorno: retorno === "todas" ? null : retorno, pagina: String(pagina + 1) })} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-ground">Próxima →</Link> : null}
          </div>
        </nav>
      )}
    </>
  );
}
