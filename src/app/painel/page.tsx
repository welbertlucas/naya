import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/ui";
import { getUser, isStaff } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

// Quem é de uma empresa vai direto para o painel dela; a equipe Naya escolhe a empresa.
export default async function Painel() {
  await getUser();
  const supabase = await createClient();
  const [{ data: clients }, staff] = await Promise.all([supabase.from("clients").select("slug, name, demo").order("name"), isStaff()]);
  if (!staff && clients?.length === 1) redirect(`/c/${clients[0].slug}`);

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
