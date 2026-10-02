import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { bookOnline, holdSlot } from "./actions";
import { bookingConfig, daySlots, demandInfo, HOLD_MINUTES, openDays, spIso, watchingNow, WEEK } from "@/lib/booking";
import { brandFontsHref, brandVars } from "@/lib/brand-kit";
import { getBrand } from "@/lib/brand-kit-data";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata = { title: "Agendar horário", robots: { index: false } };
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const ERR: Record<string, string> = {
  dados: "Preencha seu nome e um WhatsApp válido.", aceite: "Para continuar, marque que aceita o contato.", horario: "Escolha o serviço, o dia e o horário.",
  ocupado: "Esse horário acabou de ser escolhido por outra pessoa. Escolha outro, por favor.", limite: "Você já tem 3 horários marcados por aqui. Fale com a gente pelo WhatsApp.", erro: "Não foi possível agendar agora. Tente de novo.",
};

// Página pública de agendamento (portada do Motriz): serviço → profissional e dia → horário → reserva por 5 min → dados.
export default async function BookingPage({ params, searchParams }: PageProps<"/agendar/[slug]">) {
  const { slug } = await params;
  const sp = await searchParams;
  const q = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const cfg = await bookingConfig(slug);
  if (!cfg) notFound();
  const token = (await cookies()).get("naya_reserva")?.value ?? null;
  const [brand, watching, demand] = await Promise.all([getBrand(cfg.client.id, true), watchingNow(cfg.client.id), demandInfo(cfg.client.id)]);
  const offering = cfg.offerings.find((o) => o.id === q("s"));
  const pros = offering ? cfg.whoDoes(offering.id) : [];
  const days = openDays(cfg);
  const day = days.includes(q("d")) ? q("d") : "";
  const slots = offering && day ? await daySlots(cfg, offering.id, day, q("p") || null, token) : [];
  const hour = slots.some((x) => x.time === q("h") && !x.held) ? q("h") : "";
  const { data: hold } = hour && token
    ? await createAdminClient().from("booking_holds").select("expires_at").eq("token", token).eq("starts_at", spIso(day, hour)).gt("expires_at", new Date().toISOString()).maybeSingle()
    : { data: null };
  const until = hold ? new Date(hold.expires_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : null;
  const link = (extra: Record<string, string>) => `/agendar/${slug}?${new URLSearchParams(Object.entries({ s: q("s"), p: q("p"), d: day, ...extra }).filter(([, v]) => v))}`;
  const chip = (on: boolean) => `rounded-xl border px-3 py-2 text-sm ${on ? "border-transparent text-white" : "border-black/10 bg-white hover:border-black/30"}`;
  const on = { background: "var(--b-primary)" };
  const card = "flex flex-col gap-3 rounded-3xl bg-white p-5 shadow-sm";
  const dow = (d: string) => new Date(`${d}T15:00:00Z`).getUTCDay();
  const dayLabel = (d: string) => `${WEEK[dow(d)]} ${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const hidden = ["slug", "s", "p", "d", "h"].map((k) => <input key={k} type="hidden" name={k} value={k === "slug" ? slug : k === "d" ? day : k === "h" ? hour : q(k)} />);

  return (
    <main className="min-h-screen" style={{ ...brandVars(brand), background: "var(--b-light)", fontFamily: "var(--b-font)", color: "var(--b-dark)" }}>
      {/* eslint-disable-next-line @next/next/no-css-tags */}
      {brandFontsHref([brand.fontHeading, brand.fontBody]) && <link rel="stylesheet" href="/fonts/fonts.css" />}
      <div className="mx-auto flex max-w-xl flex-col gap-5 px-5 py-8">
        <header className="flex flex-col items-center gap-2 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {brand.logoUrl ? <img src={brand.logoUrl} alt={cfg.client.name} className="h-14 max-w-56 object-contain" /> : <span className="text-2xl font-bold" style={{ fontFamily: "var(--b-font-h)", color: "var(--b-primary)" }}>{brand.name ?? cfg.client.name}</span>}
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--b-font-h)" }}>Agende seu horário</h1>
          {watching > 0 && cfg.settings.enabled && <p className="rounded-full bg-black/5 px-3 py-1 text-xs">👀 {watching === 1 ? "1 pessoa está" : `${watching} pessoas estão`} escolhendo horário agora</p>}
        </header>
        {!cfg.settings.enabled ? (
          <p className={card}>O agendamento online da {cfg.client.name} não está disponível no momento. Fale com a gente pelo WhatsApp.</p>
        ) : (
          <>
            {q("erro") && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{ERR[q("erro")] ?? ERR.erro}</p>}
            <section className={card}>
              <h2 className="font-semibold">1. Serviço</h2>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {cfg.offerings.map((o) => (
                  <Link key={o.id} href={`/agendar/${slug}?s=${o.id}`} className={`${chip(o.id === offering?.id)} flex flex-col text-left`} style={o.id === offering?.id ? on : undefined}>
                    <b>{o.name}</b>
                    <span className="text-xs opacity-80">{o.duration} min{o.price ? ` · ${brl(o.price)}` : o.price === 0 ? " · grátis" : ""}</span>
                  </Link>
                ))}
                {cfg.offerings.length === 0 && <p className="text-sm opacity-70">Nenhum serviço disponível para agendar.</p>}
              </div>
            </section>
            {offering && (
              <section className={card}>
                <h2 className="font-semibold">2. Com quem e em que dia</h2>
                {pros.length > 1 && (
                  <div className="flex flex-wrap gap-2">
                    <Link href={link({ p: "", h: "" }).replace(/p=[^&]*&?/, "")} className={chip(!q("p"))} style={!q("p") ? on : undefined}>Qualquer profissional</Link>
                    {pros.map((r) => <Link key={r.id} href={link({ p: r.id, h: "" })} className={chip(q("p") === r.id)} style={q("p") === r.id ? on : undefined}>{r.name}</Link>)}
                  </div>
                )}
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {days.map((d) => (
                    <Link key={d} href={link({ d, h: "" })} className={`${chip(d === day)} shrink-0 text-center`} style={d === day ? on : undefined}>
                      {dayLabel(d)}{demand.busyWeekday(dow(d)) && <span title="Dia concorrido: costuma lotar"> 🔥</span>}
                    </Link>
                  ))}
                </div>
              </section>
            )}
            {offering && day && (
              <section className={card}>
                <h2 className="font-semibold">3. Horário</h2>
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                  {slots.map((x) => x.held ? (
                    <span key={x.time} className="rounded-xl border border-dashed border-black/15 px-2 py-2 text-center text-xs opacity-60" title="Outra pessoa está reservando este horário agora">🔒 {x.time}</span>
                  ) : (
                    <Link key={x.time} href={link({ h: x.time })} className={`${chip(x.time === hour)} text-center tabular-nums`} style={x.time === hour ? on : undefined} title={demand.busyHour(dow(day), Number(x.time.slice(0, 2))) ? "Horário concorrido: costuma lotar" : undefined}>
                      {demand.busyHour(dow(day), Number(x.time.slice(0, 2))) && "🔥 "}{x.time}
                    </Link>
                  ))}
                </div>
                {slots.length === 0 && <p className="text-sm opacity-70">Sem horários livres neste dia. Escolha outro dia.</p>}
                {slots.some((x) => x.held) && <p className="text-xs opacity-60">🔒 = alguém está reservando agora. Se a pessoa não confirmar em {HOLD_MINUTES} minutos, o horário volta a ficar livre.</p>}
                {slots.some((x) => !x.held && demand.busyHour(dow(day), Number(x.time.slice(0, 2)))) && <p className="text-xs opacity-60">🔥 = horário que costuma lotar, pelo histórico real de agendamentos.</p>}
              </section>
            )}
            {offering && day && hour && !until && (
              <form action={holdSlot} className={card}>
                {hidden}
                <p className="rounded-xl bg-black/5 px-3 py-2 text-sm"><b>{offering.name}</b> · {dayLabel(day)} às {hour}</p>
                <button className="rounded-xl px-4 py-3 text-base font-semibold text-white" style={on}>Reservar este horário</button>
                <p className="text-xs opacity-60">O horário fica guardado para você por {HOLD_MINUTES} minutos enquanto preenche os dados.</p>
              </form>
            )}
            {offering && day && hour && until && (
              <form action={bookOnline} className={card}>
                <h2 className="font-semibold">4. Seus dados</h2>
                <p className="rounded-xl bg-black/5 px-3 py-2 text-sm"><b>{offering.name}</b> · {dayLabel(day)} às {hour}{offering.price ? ` · ${brl(offering.price)}` : ""}</p>
                <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800">✓ Horário reservado para você até {until}.</p>
                {hidden}
                <input name="site" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
                <label className="flex flex-col gap-1 text-sm">Seu nome<input name="nome" required maxLength={120} autoComplete="name" className="rounded-xl border border-black/10 px-4 py-3" /></label>
                <label className="flex flex-col gap-1 text-sm">Seu WhatsApp<input name="whatsapp" required inputMode="tel" autoComplete="tel" placeholder="(11) 99999-9999" className="rounded-xl border border-black/10 px-4 py-3" /></label>
                <label className="flex flex-col gap-1 text-sm">Observação <span className="text-xs opacity-60">(opcional)</span><input name="obs" maxLength={500} className="rounded-xl border border-black/10 px-4 py-3" /></label>
                <label className="flex items-start gap-2 text-xs opacity-80"><input type="checkbox" name="aceite" required className="mt-0.5" /> Aceito receber a confirmação e os lembretes da {cfg.client.name}.</label>
                <button className="rounded-xl px-4 py-3 text-base font-semibold text-white" style={on}>Confirmar agendamento</button>
              </form>
            )}
          </>
        )}
        <p className="text-center text-[11px] opacity-50">Seus dados são usados só pela {cfg.client.name} para este atendimento.</p>
      </div>
    </main>
  );
}
