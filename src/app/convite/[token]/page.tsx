import Link from "next/link";
import { notFound } from "next/navigation";
import { acceptInvite, signUpWithInvite } from "./actions";
import { Logo } from "@/components/ui";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Convite para a equipe", robots: { index: false } };
const ERR: Record<string, string> = {
  link: "Este convite não vale mais (venceu, já foi usado ou foi desativado). Peça um novo acesso a quem cuida dos usuários.",
  outro: "Este convite é de outro e-mail. Saia e entre com o e-mail que foi cadastrado.",
  dados: "Preencha seu nome e um e-mail válido.", senha: "A senha precisa ter pelo menos 8 caracteres.", diferente: "As duas senhas não são iguais.",
  existe: "Este e-mail já tem acesso ao Naya.ia. Entre com ele e abra este link de novo para aceitar o convite.", falha: "Não foi possível concluir. Tente de novo.",
};
const input = "rounded-lg border border-line bg-ground px-3 py-2.5 text-base";

// Convite reserva: a pessoa cadastrada cria a própria senha e já entra com o perfil certo (o e-mail é o cadastrado).
export default async function InvitePage({ params, searchParams }: PageProps<"/convite/[token]">) {
  const { token } = await params;
  const { erro } = await searchParams;
  if (!/^[a-f0-9]{32}$/.test(token)) notFound();
  const { data: inv } = await createAdminClient().from("invites")
    .select("active, email, max_uses, uses, expires_at, clients:clients!invites_client_id_fkey(name), roles:roles!invites_role_id_fkey(name)").eq("token", token).maybeSingle();
  if (!inv) notFound();
  const valid = inv.active && !!inv.email && !(inv.expires_at && inv.expires_at < new Date().toISOString()) && !(inv.max_uses && inv.uses >= inv.max_uses);
  const company = (inv.clients as unknown as { name: string }).name;
  const role = (inv.roles as unknown as { name: string } | null)?.name ?? "Equipe";
  const { data: auth } = await (await createClient()).auth.getUser();
  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col gap-5">
        <div className="flex flex-col items-center gap-2 text-center">
          <Logo />
          <h1 className="font-display text-xl font-bold">Convite para a equipe da {company}</h1>
          <p className="text-sm text-muted">Você vai entrar com o perfil <b>{role}</b>.</p>
        </div>
        {typeof erro === "string" && <p className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{ERR[erro] ?? ERR.falha}</p>}
        {!valid ? <p className="rounded-xl border border-line bg-surface p-5 text-sm">{ERR.link}</p> : auth.user ? (
          <form action={acceptInvite} className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5">
            <input type="hidden" name="token" value={token} />
            <p className="text-sm">Você já está conectado. Quer entrar na equipe da {company} com este acesso? (Precisa ser o e-mail {inv.email}.)</p>
            <button className="rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:bg-accent-ink">Aceitar o convite</button>
          </form>
        ) : (
          <form action={signUpWithInvite} className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5">
            <input type="hidden" name="token" value={token} />
            <label className="flex flex-col gap-1 text-sm text-muted">Seu nome<input name="nome" required maxLength={80} autoComplete="name" className={input} /></label>
            <label className="flex flex-col gap-1 text-sm text-muted">E-mail<input value={inv.email ?? ""} readOnly className={`${input} text-muted`} /></label>
            <label className="flex flex-col gap-1 text-sm text-muted">Crie uma senha (mínimo 8)<input name="senha" type="password" required minLength={8} autoComplete="new-password" className={input} /></label>
            <label className="flex flex-col gap-1 text-sm text-muted">Repita a senha<input name="confirmar" type="password" required minLength={8} autoComplete="new-password" className={input} /></label>
            <button className="rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:bg-accent-ink">Criar meu acesso</button>
            <p className="text-center text-xs text-muted">Já tem acesso? <Link href="/login" className="underline">Entre</Link> e abra este link de novo.</p>
          </form>
        )}
      </div>
    </main>
  );
}
