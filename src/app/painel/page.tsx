import Link from "next/link";
import { redirect } from "next/navigation";
import { StaffDashboard } from "./staff-dashboard";
import { signOut } from "@/app/login/actions";
import { Logo } from "@/components/ui";
import { getUser, isStaff } from "@/lib/data";
import { staffOverview } from "@/lib/metrics";
import { dayStart } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Painel Naya" };

const PERIOD: Record<string, { days: number; label: string }> = { "7d": { days: 7, label: "Últimos 7 dias" }, "30d": { days: 30, label: "Últimos 30 dias" }, "90d": { days: 90, label: "Últimos 90 dias" } };
const now = () => new Date();

// Equipe Naya: painel com todas as empresas. Quem é de uma empresa só vai direto para ela.
export default async function Painel({ searchParams }: PageProps<"/painel">) {
  const user = await getUser();
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data: clients }, staff] = await Promise.all([supabase.from("clients").select("slug, name, demo").order("name"), isStaff()]);
  if (!staff && clients?.length === 1) redirect(`/c/${clients[0].slug}`);

  if (staff) {
    const key = typeof sp.periodo === "string" && sp.periodo in PERIOD ? sp.periodo : "30d";
    const today = now();
    const data = await staffOverview(dayStart(today, -(PERIOD[key].days - 1)).toISOString(), dayStart(today, 1).toISOString());
    const name = (user.user_metadata as { full_name?: string } | null)?.full_name?.split(" ")[0];
    return (
      <div className="min-h-screen bg-ground">
        <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3"><Logo /><span className="hidden rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent-ink sm:inline">Equipe Naya</span></div>
            <form action={signOut}><button className="text-sm text-muted hover:text-bad">Sair</button></form>
          </div>
        </header>
        <main className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 sm:px-6">
          <h1 className="font-display text-2xl font-semibold">{name ? `Olá, ${name}` : "Painel Naya"}</h1>
          <p className="mb-4 text-sm text-muted">Todas as empresas numa tela só. {PERIOD[key].label}. Clique em “Entrar” para abrir o sistema de uma empresa.</p>
          <StaffDashboard data={data} period={{ key, label: PERIOD[key].label }} nowMs={today.getTime()} aviso={typeof sp.aviso === "string" ? sp.aviso : undefined} />
        </main>
      </div>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-4 py-10">
      <Logo />
      {clients?.length ? (
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-xl font-semibold">Escolha a empresa</h1>
          {clients.map((c) => (
            <Link key={c.slug} href={`/c/${c.slug}`} className="flex items-center justify-between rounded-xl border border-line bg-surface px-4 py-3 hover:border-accent">
              <span className="font-medium">{c.name}</span>
              {c.demo && <span className="text-xs text-muted">exemplo</span>}
            </Link>
          ))}
        </div>
      ) : (
        <p className="text-muted">Seu acesso ainda não foi liberado. Fale com a equipe Naya.</p>
      )}
    </main>
  );
}
