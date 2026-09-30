import Link from "next/link";
import { createRoom, deleteRoom, type TeamMessage } from "./actions";
import { TeamChat } from "@/components/team-chat";
import { Card, Field, Notice, PageHeader, buttonClass, inputClass } from "@/components/ui";
import { getClientBySlug, getUser, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Chat da equipe" };

// Chat da equipe: só entre colaboradores (os clientes nunca veem). Grupo Geral, um grupo por setor e grupos criados pelo dono.
export default async function TeamChatPage({ params, searchParams }: PageProps<"/c/[slug]/equipe">) {
  const { slug } = await params;
  const sp = await searchParams;
  const [client, user] = await Promise.all([getClientBySlug(slug), getUser()]);
  const supabase = await createClient();
  const [perms, { data: rooms }, { data: unread }, { data: depts }] = await Promise.all([
    myPerms(client.id),
    supabase.from("team_rooms").select("id, name, department_id, is_general, departments:departments!team_rooms_department_id_fkey(name)").eq("client_id", client.id).order("is_general", { ascending: false }).order("name"),
    supabase.rpc("team_unread", { target: client.id }),
    supabase.from("departments").select("id, name").eq("client_id", client.id).order("name"),
  ]);
  const list = (rooms ?? []) as unknown as { id: string; name: string; department_id: string | null; is_general: boolean; departments: { name: string } | null }[];
  const counts = new Map(((unread ?? []) as { room_id: string; unread: number }[]).map((r) => [r.room_id, Number(r.unread)]));
  const current = list.find((r) => r.id === sp.g) ?? list[0];
  const canManage = hasPerm(perms, "equipe");
  const { data: msgs } = current
    ? await supabase.from("team_messages").select("id, user_id, author_name, body, created_at").eq("room_id", current.id).order("created_at", { ascending: false }).limit(150)
    : { data: [] };
  const base = `/c/${slug}/equipe`;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Chat da equipe" subtitle="Conversa só entre os colaboradores. Os clientes não veem nada daqui." />
      <Notice message={sp.aviso} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[280px_1fr]">
        <div className="flex flex-col gap-4">
          <Card title="Grupos">
            <ul className="flex flex-col gap-1">
              {list.map((r) => (
                <li key={r.id}>
                  <Link href={`${base}?g=${r.id}`} aria-current={r.id === current?.id ? "page" : undefined}
                    className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm ${r.id === current?.id ? "bg-accent-soft font-semibold text-accent-ink" : "hover:bg-ground"}`}>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate"># {r.name}</span>
                      <span className="text-[11px] font-normal text-muted">{r.is_general ? "Toda a equipe" : r.departments ? `Setor ${r.departments.name}` : "Toda a equipe"}</span>
                    </span>
                    {counts.get(r.id) && r.id !== current?.id ? <span className="rounded-full bg-accent px-1.5 text-xs font-semibold text-white">{counts.get(r.id)}</span> : null}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted">Cada setor criado em Configurações → Usuários ganha um grupo sozinho. Quem é do setor (e o dono) participa.</p>
          </Card>
          {canManage && (
            <Card title="Novo grupo">
              <form action={createRoom} className="flex flex-col gap-3">
                <input type="hidden" name="slug" value={slug} />
                <Field label="Nome"><input name="name" required maxLength={60} placeholder="Ex.: Plantão de sábado" className={inputClass} /></Field>
                <Field label="Quem participa">
                  <select name="department_id" className={inputClass}>
                    <option value="">Toda a equipe</option>
                    {(depts ?? []).map((d) => <option key={d.id} value={d.id}>Só o setor {d.name}</option>)}
                  </select>
                </Field>
                <button className={buttonClass}>Criar grupo</button>
              </form>
            </Card>
          )}
        </div>
        {current ? (
          <Card title={`# ${current.name}`} note={current.departments ? `Setor ${current.departments.name}` : "Toda a equipe"}
            actions={canManage && !current.is_general ? (
              <form action={deleteRoom}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={current.id} /><button className="text-xs text-muted hover:text-bad">Apagar grupo</button></form>
            ) : undefined}>
            <TeamChat key={current.id} slug={slug} roomId={current.id} me={user.id} initial={((msgs ?? []) as TeamMessage[]).reverse()} canModerate={canManage} />
          </Card>
        ) : <p className="text-sm text-muted">Nenhum grupo disponível para você.</p>}
      </div>
    </div>
  );
}
