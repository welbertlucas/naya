import Link from "next/link";
import { updateTask } from "@/app/c/[slug]/actions";
import { Card, Notice } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { SEND_STATUS, sendOrigin } from "@/lib/fila-envios";
import { formatDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

// Fila de envios (R5, docs/DESENHO_RADAR_CAMPANHAS.md): as mensagens que a Naya envia, com a campanha de cada uma. Os lembretes da equipe ficam no Radar.
// Quem tem só Marketing Digital vê as mensagens de campanha; quem também tem o Radar vê todas (regra do banco).
export default async function SendQueuePage({ params, searchParams }: PageProps<"/c/[slug]/campanhas/fila">) {
  const { slug } = await params;
  const sp = await searchParams;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_tasks")
    .select("id, reason, message, media_url, status, campaign_id, created_by_name, created_at, last_error, contacts:contacts!crm_tasks_contact_id_fkey(name)")
    .eq("client_id", client.id)
    .eq("kind", "mensagem_ia")
    .order("created_at", { ascending: false })
    .limit(100);
  const ids = [...new Set((data ?? []).map((t) => t.campaign_id).filter((x): x is string => !!x))];
  const { data: camps } = ids.length ? await supabase.from("campaigns").select("id, name").eq("client_id", client.id).in("id", ids) : { data: [] as { id: string; name: string }[] };
  const names = new Map((camps ?? []).map((c) => [c.id, c.name]));
  const canCancel = hasPerm(perms, "radar");
  return (
    <div className="flex flex-col gap-5">
      <Notice message={typeof sp.aviso === "string" ? sp.aviso : undefined} />
      <Card title="Fila de envios" note="a Naya envia pelo canal de cada cliente quando os canais estiverem conectados">
        <p className="mb-3 text-sm text-muted">Para mandar para muita gente, <Link href={`/c/${slug}/campanhas/criador`} className="text-accent hover:underline">crie uma campanha</Link>. Lembretes para a equipe ficam no <Link href={`/c/${slug}/radar?aba=fila`} className="text-accent hover:underline">Radar</Link>.</p>
        <ul className="flex flex-col divide-y divide-line">
          {(data ?? []).map((t) => {
            const contact = t.contacts as unknown as { name: string | null } | null;
            return (
              <li key={t.id} className="flex flex-col gap-1.5 py-3 md:flex-row md:items-start md:justify-between">
                <div className="flex flex-col gap-1">
                  <span className="text-sm">
                    <strong>{contact?.name ?? "Contato"}</strong> · <span className="text-muted">
                      {t.campaign_id ? <Link href={`/c/${slug}/campanhas/criador/${t.campaign_id}`} className="hover:underline">{sendOrigin(t, names.get(t.campaign_id) ?? null)}</Link> : sendOrigin(t, null)}
                    </span>
                  </span>
                  {t.message && <p className="text-sm text-muted">“{t.message}”</p>}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {t.media_url && <img src={t.media_url} alt="Imagem que vai junto" className="size-16 rounded-lg border border-line object-cover" />}
                  <span className="text-xs text-muted">Criado por {t.created_by_name ?? "—"} em {formatDay(t.created_at)}</span>
                  {t.status === "falhou" && t.last_error && <span className="text-xs text-bad">Motivo: {t.last_error}</span>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs ${t.status === "falhou" ? "bg-bad-soft text-bad" : "bg-ground"}`}>{SEND_STATUS[t.status] ?? t.status}</span>
                  {t.status === "fila" && canCancel && (
                    <form action={updateTask}>
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="id" value={t.id} />
                      <input type="hidden" name="status" value="cancelada" />
                      <input type="hidden" name="back" value="campanhas/fila" />
                      <button className="rounded-md border border-line px-2 py-1 text-xs hover:bg-ground">Cancelar</button>
                    </form>
                  )}
                </div>
              </li>
            );
          })}
          {(data ?? []).length === 0 && <li className="py-4 text-sm text-muted">Nenhuma mensagem na fila. Crie uma campanha e dispare para ver os envios aqui.</li>}
        </ul>
      </Card>
    </div>
  );
}
