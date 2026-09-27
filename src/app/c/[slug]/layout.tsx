import Link from "next/link";
import { MobileNav, SideNav } from "@/components/nav";
import { Logo } from "@/components/ui";
import { signOut } from "@/app/login/actions";
import { getClientBySlug, getUser, isStaff, myPerms } from "@/lib/data";
import { waitingReply } from "@/lib/metrics";
import { createClient } from "@/lib/supabase/server";

export default async function ClientLayout({ children, params }: LayoutProps<"/c/[slug]">) {
  const { slug } = await params;
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  const [perms, staff, waiting, { data: member }] = await Promise.all([
    myPerms(client.id), isStaff(), waitingReply(client.id),
    (await createClient()).from("members").select("name").eq("client_id", client.id).eq("user_id", user.id).maybeSingle(),
  ]);
  const name = (user.user_metadata as { full_name?: string })?.full_name || member?.name || "Defina seu nome";
  const badges: Record<string, number> = waiting.length ? { "/conversas": waiting.length } : {};
  const nav = { slug, perms, badges };
  const account = (
    <div className="flex flex-col gap-1 border-t border-side-hover pt-4 text-sm">
      <span className="font-medium text-white">{name}</span>
      <span className="text-xs text-side-muted">{staff ? "Equipe Naya" : perms.includes("*") ? "Dono" : "Equipe"}</span>
      <div className="mt-2 flex gap-3 text-xs">
        <Link href="/conta/senha" className="text-side-text hover:text-white">Minha senha</Link>
        <form action={signOut}><button className="text-side-text hover:text-white">Sair</button></form>
        {staff && <Link href="/painel" className="text-side-text hover:text-white">Trocar empresa</Link>}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 bg-side px-4 py-3 lg:hidden">
        <div className="flex min-w-0 items-center gap-3">
          <Logo light />
          <span className="truncate text-sm text-side-text">{client.name}</span>
        </div>
        <MobileNav {...nav} />
      </header>
      <nav className="hidden w-60 shrink-0 flex-col gap-6 bg-side px-4 py-6 lg:flex">
        <div className="px-3"><Logo light /></div>
        <div className="px-3 font-medium text-white">{client.name}</div>
        <div className="flex-1"><SideNav {...nav} /></div>
        <div className="px-3">{account}</div>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        {client.demo && (
          <div className="bg-brand-soft px-4 py-2 text-center text-sm text-brand sm:px-8">
            Empresa de exemplo: os clientes, conversas e números são fictícios, para você conhecer o sistema.
          </div>
        )}
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">{children}</main>
        <div className="border-t border-line px-4 py-4 lg:hidden">{account}</div>
      </div>
    </div>
  );
}
