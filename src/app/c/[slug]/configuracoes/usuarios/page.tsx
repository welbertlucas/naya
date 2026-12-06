import { addSuggestedProfiles, createDepartment, createInvite, createProfile, deleteDepartment, deleteProfile, disableInvite, inviteByEmail, removeUser, sendMemberPasswordLink, updateMember, saveProfile, setUserDepartment, setUserProfile } from "./actions";
import { CopyButton } from "@/components/copy-button";
import { Card, NoAccess, Notice } from "@/components/ui";
import { getClientBySlug, getUser, hasPerm, myPerms } from "@/lib/data";
import { PERMISSIONS, PERM_GROUPS, PROFILE_PRESETS } from "@/lib/profiles";
import { createClient } from "@/lib/supabase/server";

const input = "rounded-lg border border-line bg-ground px-3 py-2 text-sm";
const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const LABEL = new Map<string, string>(PERMISSIONS.map((p) => [p.key, p.label]));

// Usuários e permissões: quem acessa, com qual perfil, o que cada perfil vê e os links de convite.
export default async function UsersPage({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/usuarios">) {
  const { slug } = await params;
  const { aviso, link, para } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "equipe")) return <NoAccess area="Usuários e permissões" />;
  const supabase = await createClient();
  const [{ data: members }, { data: roles }, { data: invites }, me, { data: depts }, { data: owner }] = await Promise.all([
    supabase.from("members").select("user_id, role_id, name, email, created_at, department_id").eq("client_id", client.id).order("created_at"),
    supabase.from("roles").select("id, name, description, perms, is_owner").eq("client_id", client.id).order("is_owner", { ascending: false }).order("name"),
    supabase.from("invites").select("id, token, label, role_id, max_uses, uses, expires_at, created_at, created_by_name").eq("client_id", client.id).eq("active", true).order("created_at", { ascending: false }),
    getUser(),
    supabase.from("departments").select("id, name").eq("client_id", client.id).order("name"),
    supabase.rpc("can_manage_owner", { target: client.id }),
  ]);
  // F58: só o dono (ou a equipe Naya) vê a opção "Dono" e mexe no perfil ou no acesso de quem é dono.
  const isOwner = owner === true;
  const ownerRole = new Set((roles ?? []).filter((r) => r.is_owner).map((r) => r.id));
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const nowIso = new Date(new Date().setSeconds(0, 0)).toISOString();
  const roleName = (id: string | null) => (roles ?? []).find((r) => r.id === id)?.name;
  const inUse = (id: string) => (members ?? []).filter((m) => m.role_id === id).length;
  const editable = (roles ?? []).filter((r) => !r.is_owner);
  const presetsMissing = PROFILE_PRESETS.filter((p) => !(roles ?? []).some((r) => r.name.toLowerCase() === p.name.toLowerCase())).length;
  const profileOptions = (roles ?? []).filter((r) => isOwner || !r.is_owner).map((r) => <option key={r.id} value={r.id}>{r.is_owner ? "Dono (acesso total)" : r.name}</option>);
  const hidden = <input type="hidden" name="slug" value={slug} />;

  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      {typeof link === "string" && (invites ?? []).some((i) => i.token === link) && (() => {
        const url = `${site}/convite/${link}`;
        const who = typeof para === "string" ? para.slice(0, 80) : "a pessoa";
        const text = `Oi! Criei o seu acesso ao ${client.name} no Naya. Abra o link, confirme o seu e-mail e crie a sua senha: ${url}`;
        return (
          <div role="status" className="flex flex-col gap-2 rounded-xl border border-accent bg-accent-soft p-4 text-sm">
            <b>Acesso criado para {who}. Falta só mandar o link.</b>
            <span className="text-muted">O e-mail automático não pôde sair agora (o envio grátis tem limite de 2 por hora). Mande este link pelo WhatsApp: a pessoa abre, cria a própria senha e já entra. Ele vale por 7 dias e só pode ser usado uma vez.</span>
            <code className="break-all rounded-lg bg-surface px-3 py-2 text-xs">{url}</code>
            <div className="flex flex-wrap gap-3">
              <CopyButton text={url} label="Copiar link" className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white" />
              <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs hover:border-accent">Enviar pelo WhatsApp</a>
            </div>
          </div>
        );
      })()}

      <Card title="Usuários" note={`${(members ?? []).length} com acesso ao painel`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="py-2 pr-3 font-medium">Nome</th><th className="py-2 pr-3 font-medium">Perfil</th><th className="py-2 pr-3 font-medium">Setor</th><th className="py-2 pr-3 font-medium">Desde</th><th className="py-2 font-medium" /></tr></thead>
            <tbody>
              {(members ?? []).map((m) => {
                const mine = m.user_id === me.id;
                const locked = !isOwner && !!m.role_id && ownerRole.has(m.role_id); // dono, visto por quem não é dono: sem trocar perfil nem remover
                return (
                  <tr key={m.user_id} className="border-t border-line">
                    <td className="py-2 pr-3">
                      <b className="block">{m.name ?? m.email ?? "Usuário"}{mine ? " (você)" : ""}</b>{m.name && m.email && <span className="text-xs text-muted">{m.email}</span>}
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-accent">Editar</summary>
                        <div className="mt-2 flex flex-col gap-2 rounded-lg border border-line bg-ground p-3">
                          <form action={updateMember} className="flex flex-wrap items-end gap-2">
                            {hidden}<input type="hidden" name="user_id" value={m.user_id} />
                            <label className="flex flex-col gap-1 text-xs text-muted">Nome nesta empresa (aparece nas assinaturas)
                              <input name="name" required maxLength={80} defaultValue={m.name ?? ""} autoComplete="off" className={input} />
                            </label>
                            <button className="rounded-lg border border-line bg-surface px-3 py-2 text-xs hover:bg-ground">Salvar nome</button>
                          </form>
                          <p className="text-xs text-muted">E-mail de acesso: {m.email ?? "—"}. {mine ? "Foto, assinatura e senha você muda em Minha conta." : "O e-mail de acesso só a própria pessoa troca."}</p>
                          {!mine && m.email && (
                            <form action={sendMemberPasswordLink}>{hidden}<input type="hidden" name="user_id" value={m.user_id} />
                              <button className="text-xs text-accent hover:underline">Enviar e-mail para a pessoa criar uma senha nova</button>
                            </form>
                          )}
                        </div>
                      </details>
                    </td>
                    <td className="py-2 pr-3">
                      {mine || locked ? <span className="text-muted">{locked ? "Dono (acesso total)" : roleName(m.role_id) ?? "Equipe"}</span> : (
                        <form action={setUserProfile} className="flex gap-2">
                          {hidden}<input type="hidden" name="user_id" value={m.user_id} />
                          <select name="profile" defaultValue={m.role_id ?? ""} className={input}>{profileOptions}</select>
                          <button className="rounded-lg border border-line px-3 text-xs hover:bg-ground">Salvar</button>
                        </form>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <form action={setUserDepartment} className="flex gap-2">
                        {hidden}<input type="hidden" name="user_id" value={m.user_id} />
                        <select name="department_id" defaultValue={m.department_id ?? ""} className={input}><option value="">Sem setor</option>{(depts ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
                        <button className="rounded-lg border border-line px-3 text-xs hover:bg-ground">Salvar</button>
                      </form>
                    </td>
                    <td className="py-2 pr-3 text-muted">{day(m.created_at)}</td>
                    <td className="py-2 text-right">{!mine && !locked && <form action={removeUser}>{hidden}<input type="hidden" name="user_id" value={m.user_id} /><button className="text-xs text-bad hover:underline">Remover</button></form>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <form action={inviteByEmail} className="grid grid-cols-1 gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_1fr_1fr_auto]">
          {hidden}
          <input name="name" placeholder="Nome" className={input} />
          <input name="email" type="email" required placeholder="E-mail" className={input} />
          <select name="profile" defaultValue={editable[0]?.id ?? ""} className={input}>{profileOptions}</select>
          <button className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink">Convidar por e-mail</button>
        </form>
      </Card>

      <Card title="Setores" note="usados no Dashboard (espera, duração e NPS por setor) e nos grupos do Chat da equipe">
        <ul className="flex flex-wrap gap-2">
          {(depts ?? []).map((d) => (
            <li key={d.id} className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-sm">
              {d.name} <span className="text-xs text-muted">({(members ?? []).filter((m) => m.department_id === d.id).length})</span>
              <form action={deleteDepartment}>{hidden}<input type="hidden" name="id" value={d.id} /><button className="text-xs text-muted hover:text-bad" aria-label={`Remover ${d.name}`}>✕</button></form>
            </li>
          ))}
          {(depts ?? []).length === 0 && <li className="text-sm text-muted">Nenhum setor ainda. Ex.: Recepção, Comercial, Estética.</li>}
        </ul>
        <form action={createDepartment} className="flex gap-2">
          {hidden}
          <input name="name" required maxLength={60} placeholder="Nome do setor" className={input} />
          <button className="rounded-lg border border-accent px-4 py-2 text-sm font-medium text-accent hover:bg-accent-soft">Criar setor</button>
        </form>
      </Card>

      <Card title="Link de convite" note="a pessoa faz o próprio cadastro">
        <form action={createInvite} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto_auto_auto]">
          {hidden}
          <input name="label" placeholder="Para quem (ex.: equipe da recepção)" className={input} />
          <select name="profile" defaultValue={editable[0]?.id ?? ""} className={input} aria-label="Perfil">{editable.map((r) => <option key={r.id} value={r.id}>Entra como: {r.name}</option>)}</select>
          <select name="days" defaultValue="7" className={input} aria-label="Validade"><option value="1">Vale 1 dia</option><option value="7">Vale 7 dias</option><option value="30">Vale 30 dias</option><option value="0">Sem prazo</option></select>
          <select name="max_uses" defaultValue="1" className={input} aria-label="Usos"><option value="1">1 pessoa</option><option value="5">até 5</option><option value="20">até 20</option><option value="0">sem limite</option></select>
          <button className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink">Criar link</button>
        </form>
        {(invites ?? []).length > 0 && (
          <ul className="flex flex-col divide-y divide-line text-sm">
            {(invites ?? []).map((i) => {
              const expired = i.expires_at !== null && i.expires_at < nowIso;
              const full = i.max_uses && i.uses >= i.max_uses;
              return (
                <li key={i.id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="min-w-0 flex-1"><b>{i.label ?? "Convite"}</b> <span className="text-xs text-muted">· entra como {roleName(i.role_id) ?? "Equipe"} · {i.uses}{i.max_uses ? `/${i.max_uses}` : ""} cadastro(s){i.expires_at ? ` · até ${day(i.expires_at)}` : ""}{i.created_by_name ? ` · criado por ${i.created_by_name}` : ""}</span></span>
                  {expired || full ? <span className="text-xs text-muted">{full ? "usado" : "vencido"}</span> : <CopyButton text={`${site}/convite/${i.token}`} />}
                  <form action={disableInvite}>{hidden}<input type="hidden" name="id" value={i.id} /><button className="text-xs text-muted hover:text-bad">Desativar</button></form>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs text-muted">Quem abre o link cria o próprio acesso (nome, e-mail e senha) e já entra com o perfil escolhido.</p>
      </Card>

      <Card title="Perfis e o que cada um vê">
        {presetsMissing > 0 && (
          <form action={addSuggestedProfiles} className="flex flex-wrap items-center gap-3 rounded-lg bg-accent-soft/50 px-3 py-2 text-sm">
            {hidden}
            <span>Sugestões: {PROFILE_PRESETS.map((p) => p.name).join(", ")}.</span>
            <button className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-ink">Adicionar {presetsMissing} perfil(is) sugerido(s)</button>
          </form>
        )}
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {editable.map((r) => (
            <form key={r.id} action={saveProfile} className="flex flex-col gap-3 rounded-xl border border-line p-4">
              {hidden}<input type="hidden" name="id" value={r.id} />
              <div className="flex flex-wrap items-center gap-2">
                <input name="name" defaultValue={r.name} className={`${input} font-semibold`} aria-label="Nome do perfil" />
                <span className="text-xs text-muted">{inUse(r.id)} pessoa(s)</span>
              </div>
              <input name="description" defaultValue={r.description ?? ""} placeholder="Para que serve este perfil" className={input} />
              {PERM_GROUPS.map((g) => (
                <fieldset key={g.title} className="flex flex-col gap-1">
                  <legend className="text-xs font-medium text-muted">{g.title}</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {g.keys.map((k) => (
                      <label key={k} className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                        <input type="checkbox" name="perms" value={k} defaultChecked={(r.perms as string[]).includes(k)} /> {LABEL.get(k) ?? k}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
              <div className="flex items-center gap-3">
                <button className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-ink">Salvar perfil</button>
                <button formAction={deleteProfile} className="text-xs text-muted hover:text-bad">Excluir</button>
              </div>
            </form>
          ))}
        </div>
        <form action={createProfile} className="grid grid-cols-1 gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_1fr_1fr_auto]">
          {hidden}
          <input name="name" required placeholder="Nome do novo perfil" className={input} />
          <select name="preset" className={input} defaultValue=""><option value="">Começar do básico</option>{PROFILE_PRESETS.map((p) => <option key={p.name} value={p.name}>Começar como {p.name}</option>)}</select>
          <input name="description" placeholder="Descrição (opcional)" className={input} />
          <button className="rounded-lg border border-accent px-4 py-2 text-sm font-medium text-accent hover:bg-accent-soft">Criar perfil</button>
        </form>
        <p className="text-xs text-muted">O perfil Dono e a equipe Naya sempre veem tudo.</p>
      </Card>
    </div>
  );
}
