import Link from "next/link";
import { setAppointmentStatus } from "../actions";
import { Empty, PageHeader, Pill } from "@/components/ui";
import { APPOINTMENT_STATUS } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatBRL, formatTime } from "@/lib/format";
import { dayStart } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";

const VIEWS = [
  { key: "proximos", label: "Próximos 7 dias", from: 0, to: 7 },
  { key: "hoje", label: "Hoje", from: 0, to: 1 },
  { key: "passados", label: "Últimos 7 dias", from: -7, to: 0 },
] as const;
const TONE: Record<string, "brand" | "ok" | "bad" | "warn" | "muted"> = { marcado: "warn", confirmado: "brand", compareceu: "ok", faltou: "bad", cancelado: "muted" };

type Appt = { id: string; starts_at: string; ends_at: string; status: string; source: string; contact_id: string; contacts: { name: string | null } | null; offerings: { name: string; price: number | null } | null; professionals: { name: string } | null };

const dayTitle = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", timeZone: "America/Sao_Paulo" });

export default async function Agenda({ params, searchParams }: PageProps<"/c/[slug]/agenda">) {
  const { slug } = await params;
  const sp = await searchParams;
  const view = VIEWS.find((v) => v.key === sp.ver) ?? VIEWS[0];
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const now = new Date();
  const [{ data }, { data: pros }, perms] = await Promise.all([
    (() => {
      let q = supabase.from("appointments").select("id, starts_at, ends_at, status, source, contact_id, contacts:contacts!appointments_contact_id_fkey(name), offerings:offerings!appointments_offering_id_fkey(name, price), professionals:professionals!appointments_professional_id_fkey(name)")
        .eq("client_id", client.id).gte("starts_at", dayStart(now, view.from).toISOString()).lt("starts_at", dayStart(now, view.to).toISOString()).order("starts_at");
      if (typeof sp.pro === "string") q = q.eq("professional_id", sp.pro);
      return q;
    })(),
    supabase.from("professionals").select("id, name").eq("client_id", client.id).eq("active", true).order("name"),
    myPerms(client.id),
  ]);
  const appts = (data ?? []) as unknown as Appt[];
  const canEdit = hasPerm(perms, "agenda");
  const byDay = new Map<string, Appt[]>();
  for (const a of appts) {
    const k = new Date(a.starts_at).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    byDay.set(k, [...(byDay.get(k) ?? []), a]);
  }
  const base = `/c/${slug}/agenda`;
  const qs = (o: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ ver: view.key, pro: typeof sp.pro === "string" ? sp.pro : undefined, ...o }).filter(([, v]) => v) as [string, string][]);
    return `${base}?${u}`;
  };

  return (
    <>
      <PageHeader eyebrow={client.name} title="Agenda" subtitle="Agendamentos feitos pela IA, pela equipe e pelo agendamento online." />
      <div className="mb-5 flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <Link key={v.key} href={qs({ ver: v.key })} className={`rounded-full border px-3 py-1 text-sm ${v.key === view.key ? "border-accent bg-accent text-white" : "border-line bg-surface"}`}>{v.label}</Link>
        ))}
        <span className="mx-1 hidden w-px bg-line sm:block" />
        <Link href={qs({ pro: undefined })} className={`rounded-full border px-3 py-1 text-sm ${!sp.pro ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface"}`}>Todos</Link>
        {(pros ?? []).map((p) => (
          <Link key={p.id} href={qs({ pro: p.id })} className={`rounded-full border px-3 py-1 text-sm ${sp.pro === p.id ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface"}`}>{p.name}</Link>
        ))}
      </div>

      {byDay.size === 0 && <Empty>Nenhum agendamento nesse período.</Empty>}
      <div className="flex flex-col gap-6">
        {[...byDay.entries()].map(([day, list]) => (
          <section key={day}>
            <h2 className="mb-2 font-display font-semibold capitalize">{dayTitle(list[0].starts_at)}</h2>
            <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-surface">
              {list.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-4">
                    <span className="w-12 shrink-0 font-display font-semibold">{formatTime(a.starts_at)}</span>
                    <div className="min-w-0">
                      <Link href={`/c/${slug}/clientes/${a.contact_id}`} className="font-medium hover:text-accent">{a.contacts?.name ?? "Sem nome"}</Link>
                      <p className="text-sm text-muted">
                        {a.offerings?.name ?? "Atendimento"} · {a.professionals?.name ?? "Sem profissional"}
                        {a.offerings?.price ? ` · ${formatBRL(Number(a.offerings.price))}` : ""}
                        {a.source === "ia" ? " · marcado pela IA" : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={TONE[a.status]}>{APPOINTMENT_STATUS[a.status]}</Pill>
                    {canEdit && a.status !== "cancelado" && (
                      <div className="flex gap-1">
                        {(new Date(a.starts_at) > now ? ["confirmado", "cancelado"] : ["compareceu", "faltou"]).filter((s) => s !== a.status).map((s) => (
                          <form key={s} action={setAppointmentStatus.bind(null, slug, a.id, s)}>
                            <button className="rounded-md border border-line px-2 py-1 text-xs hover:bg-accent-soft">
                              {s === "confirmado" ? "Confirmar" : s === "cancelado" ? "Cancelar" : s === "compareceu" ? "Compareceu" : "Faltou"}
                            </button>
                          </form>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
