import Link from "next/link";
import { deleteAta } from "./actions";
import { NewAtaForm } from "@/components/new-ata-form";
import { Card, ghostButtonClass, Notice } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { listAtas } from "@/lib/meeting-minutes-store";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });

// Atas de reunião: independentes dos relatórios. Criar, editar depois (com registro de quem e quando) e baixar em PDF ou Word.
export default async function AtasPage({ params, searchParams }: PageProps<"/c/[slug]/relatorios/atas">) {
  const { slug } = await params;
  const sp = await searchParams;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "relatorios")) return null;
  const supabase = await createClient();
  const manager = hasPerm(perms, "equipe");
  const [history, { data: auth }] = await Promise.all([listAtas(client.id), supabase.auth.getUser()]);
  const base = `/c/${slug}/relatorios/atas`;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href={`/c/${slug}/relatorios`} className={ghostButtonClass}>← Relatórios</Link>
      </div>
      <Notice message={sp.aviso} />
      <Card title="Nova ata de reunião" note="fica no histórico, editável depois">
        <NewAtaForm slug={slug} />
      </Card>
      <Card title="Histórico" note={`${history.length} ${plural(history.length, "ata", "atas")}`}>
        {history.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr><th className="py-2 pr-3 font-medium">Ata</th><th className="py-2 pr-3 font-medium">Criada por</th><th className="py-2 pr-3 font-medium">Última edição</th><th className="py-2 font-medium" /></tr>
              </thead>
              <tbody>
                {history.map((r) => (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="py-2.5 pr-3"><Link href={`${base}/${r.id}`} className="font-medium hover:underline">{r.title}</Link></td>
                    <td className="py-2.5 pr-3"><div>{r.created_by_name ?? "—"}</div><div className="text-xs text-muted">{when(r.created_at)}</div></td>
                    <td className="py-2.5 pr-3">{r.updated_at ? <><div>{r.updated_by_name}</div><div className="text-xs text-muted">{when(r.updated_at)}</div></> : <span className="text-muted">—</span>}</td>
                    <td className="py-2.5">
                      <div className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs">
                        <Link href={`${base}/${r.id}`} className="text-accent hover:underline">Abrir</Link>
                        {(manager || r.created_by === auth.user?.id) && (
                          <form action={deleteAta}>
                            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={r.id} />
                            <button className="text-bad hover:underline">Excluir</button>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-muted">Nenhuma ata gerada ainda. As que você criar aparecem aqui, com quem criou/editou e quando.</p>}
      </Card>
    </div>
  );
}
