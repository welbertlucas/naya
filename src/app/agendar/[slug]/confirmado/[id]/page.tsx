import Link from "next/link";
import { notFound } from "next/navigation";
import { brandFontsHref, brandVars } from "@/lib/brand-kit";
import { getBrand } from "@/lib/brand-kit-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { moduleAllowed } from "@/lib/module-access-data";

export const metadata = { title: "Agendamento confirmado", robots: { index: false } };

// Confirmação do agendamento online.
const recentSince = () => new Date(Date.now() - 86400000).toISOString();

export default async function Confirmed({ params }: PageProps<"/agendar/[slug]/confirmado/[id]">) {
  const { slug, id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const admin = createAdminClient();
  const { data: a } = await admin.from("appointments")
    .select("starts_at, client_id, source, status, created_at, offerings:offerings!appointments_offering_id_fkey(name), professionals:professionals!appointments_professional_id_fkey(name), clients:clients!appointments_client_id_fkey(name, slug)")
    .eq("id", id).eq("source", "online").gte("created_at", recentSince()).maybeSingle();
  const c = a?.clients as unknown as { name: string; slug: string } | null;
  // Só mostra agendamentos online recentes da própria empresa (o endereço não serve para espiar outros).
  if (!a || !c || c.slug !== slug) notFound();
  // Agenda como módulo comercial: com o módulo desligado a página deixa de existir (o agendamento online já nem abre).
  if (!(await moduleAllowed(a.client_id, "agenda", "booking:confirmado"))) notFound();
  const brand = await getBrand(a.client_id, true);
  const when = new Date(a.starts_at).toLocaleString("pt-BR", { weekday: "long", day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  return (
    <main className="grid min-h-screen place-items-center px-5" style={{ ...brandVars(brand), background: "var(--b-light)", fontFamily: "var(--b-font)", color: "var(--b-dark)" }}>
      {/* eslint-disable-next-line @next/next/no-css-tags */}
      {brandFontsHref([brand.fontHeading, brand.fontBody]) && <link rel="stylesheet" href="/fonts/fonts.css" />}
      <section className="flex max-w-md flex-col gap-3 rounded-3xl bg-white p-6 text-center shadow-sm">
        <span className="text-4xl">{a.status === "pendente" ? "📝" : "🎉"}</span>
        <h1 className="text-2xl font-bold">{a.status === "pendente" ? "Pedido enviado!" : "Horário marcado!"}</h1>
        <p><b>{(a.offerings as unknown as { name: string } | null)?.name}</b>{(a.professionals as unknown as { name: string } | null)?.name ? ` com ${(a.professionals as unknown as { name: string }).name}` : ""}</p>
        <p className="capitalize">{when}</p>
        <p className="text-sm opacity-70">
          {a.status === "pendente"
            ? `Esse horário já ficou reservado para você. Assim que a equipe da ${c.name} confirmar, você recebe um aviso.`
            : `A equipe da ${c.name} vai confirmar com você. Se precisar remarcar, é só avisar.`}
        </p>
        <Link href={`/agendar/${slug}`} className="text-sm underline opacity-70">Marcar outro horário</Link>
      </section>
    </main>
  );
}
