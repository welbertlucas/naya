import { markHandled } from "./actions";
import { ChannelBadge, Empty, NoAccess, Notice, PageHeader, buttonClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { ABANDONED_WINDOW_DAYS, listAbandonedInbound } from "@/lib/inbound-failures-view";

const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const KIND: Record<string, string> = { texto: "texto", audio: "áudio", imagem: "imagem", arquivo: "arquivo" };

// Mensagens de clientes que a Naya não conseguiu gravar mesmo depois de várias tentativas (F10). Não estão na conversa: a equipe lê aqui, responde por fora (pelo celular ou pelo canal)
// e marca "Já tratei". Ao marcar, o texto guardado é apagado.
export default async function NotReceivedPage({ params, searchParams }: PageProps<"/c/[slug]/conversas/nao-recebidas">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "conversas")) return <NoAccess area="Mensagens não recebidas" />;
  const list = await listAbandonedInbound(client.id);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader crumbs={[{ label: "Conversas", href: `/c/${slug}/conversas` }, { label: "Mensagens não recebidas" }]} title="Mensagens não recebidas"
        subtitle={`A Naya tentou várias vezes e não conseguiu guardar estas mensagens (últimos ${ABANDONED_WINDOW_DAYS} dias). Leia, responda ao cliente por fora e marque como tratada.`} />
      <Notice message={aviso} />
      {list.length === 0 ? <Empty>Nenhuma mensagem pendente. Tudo o que chegou foi guardado. ✓</Empty> : (
        <ul className="flex flex-col gap-3">
          {list.map((m) => (
            <li key={m.id} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                {m.channel && <ChannelBadge kind={m.channel} />}
                <b>{m.name ?? "Sem nome"}</b>
                {m.phone && <span className="text-muted">{m.phone}</span>}
                <span className="text-xs text-muted">{when(m.at)} · {KIND[m.kind] ?? m.kind} · {m.attempts} tentativas</span>
              </div>
              <p className="whitespace-pre-wrap rounded-lg bg-ground px-3 py-2 text-sm">{m.text || (m.kind === "audio" ? "🎤 Áudio (o arquivo não foi guardado)" : "(sem texto)")}</p>
              {m.error && <p className="text-xs text-muted">Motivo: {m.error}</p>}
              <form action={markHandled} className="flex justify-end">
                <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={m.id} />
                <button className={buttonClass}>Já tratei</button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
