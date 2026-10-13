import { notFound } from "next/navigation";
import { submitSurvey } from "./actions";
import { brandFontsHref, brandVars } from "@/lib/brand-kit";
import { getBrand } from "@/lib/brand-kit-data";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata = { title: "Pesquisa de satisfação", robots: { index: false } };

// Pesquisa de satisfação que o cliente recebe por link (WhatsApp, e-mail...). Sem login: o link é único e vale para uma resposta.
export default async function SurveyPage({ params, searchParams }: PageProps<"/pesquisa/[token]">) {
  const { token } = await params;
  const { enviado } = await searchParams;
  if (!/^[0-9a-f]{64}$/.test(token)) notFound();
  const admin = createAdminClient();
  const { data: invite } = await admin.from("nps_invites")
    .select("client_id, answered_at, response_id, clients:clients!nps_invites_client_id_fkey(name), professionals:professionals!nps_invites_professional_id_fkey(name)")
    .eq("token", token).maybeSingle();
  if (!invite) notFound();
  const company = (invite.clients as unknown as { name: string }).name;
  const brand = await getBrand(invite.client_id, true);
  const shell = (children: React.ReactNode) => (
    <main className="min-h-screen px-4 py-8" style={{ ...brandVars(brand), background: "var(--b-light)", fontFamily: "var(--b-font)", color: "var(--b-dark)" }}>
      {/* eslint-disable-next-line @next/next/no-css-tags */}
      {brandFontsHref([brand.fontHeading, brand.fontBody]) && <link rel="stylesheet" href="/fonts/fonts.css" />}
      <div className="mx-auto flex max-w-lg flex-col gap-6 rounded-3xl bg-white p-6 shadow-sm">{children}</div>
    </main>
  );

  if (invite.answered_at || enviado) {
    const { data: s } = await admin.from("client_settings").select("google_review_url, review_min_score").eq("client_id", invite.client_id).maybeSingle();
    const { data: r } = invite.response_id ? await admin.from("nps_responses").select("score").eq("id", invite.response_id).maybeSingle() : { data: null };
    const ask = !!s?.google_review_url && r && r.score >= (s.review_min_score ?? 9);
    return shell(
      <div className="flex flex-col gap-3 text-center">
        <span className="text-4xl">💜</span>
        <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--b-font-h)" }}>Obrigado!</h1>
        <p className="text-sm opacity-80">Sua opinião ajuda {company} a melhorar a cada atendimento.</p>
        {ask && <a href={s!.google_review_url!} target="_blank" rel="noreferrer" className="rounded-xl px-4 py-3 font-semibold text-white" style={{ background: "var(--b-primary)" }}>⭐ Avaliar no Google</a>}
      </div>,
    );
  }

  const { data: points } = await admin.from("nps_touchpoints").select("id, name, asks_professional").eq("client_id", invite.client_id).eq("active", true).order("sort");
  const pro = (invite.professionals as unknown as { name: string } | null)?.name;
  const list = (points ?? []).filter((t) => !t.asks_professional || pro);

  return shell(
    <>
      <header className="flex flex-col gap-1">
        <p className="text-xs font-semibold uppercase tracking-wider opacity-70">{company}</p>
        <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--b-font-h)" }}>Como foi seu atendimento?</h1>
        <p className="text-sm opacity-70">Leva menos de 1 minuto. Notas de 0 a 10.</p>
      </header>
      <form action={submitSurvey} className="flex flex-col gap-6">
        <input type="hidden" name="token" value={token} />
        <Scale name="score" label={`De 0 a 10, qual a chance de você recomendar ${company} para um amigo?`} required />
        {list.length > 0 && (
          <fieldset className="flex flex-col gap-5 border-t border-black/10 pt-5">
            <legend className="mb-2 text-sm font-semibold">Dê uma nota para cada parte do atendimento (opcional)</legend>
            {list.map((t) => <Scale key={t.id} name={`tp_${t.id}`} label={t.asks_professional ? `${pro} (quem te atendeu)` : t.name} />)}
          </fieldset>
        )}
        <label className="flex flex-col gap-1 text-sm">
          Quer contar mais alguma coisa? (opcional)
          <textarea name="comment" rows={3} maxLength={1000} className="rounded-lg border border-black/15 px-3 py-2 text-base" />
        </label>
        <button className="rounded-xl px-4 py-3 font-semibold text-white" style={{ background: "var(--b-primary)" }}>Enviar avaliação</button>
      </form>
    </>,
  );
}

function Scale({ name, label, required = false }: { name: string; label: string; required?: boolean }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{label}{required && <span className="text-red-600"> *</span>}</legend>
      <div className="grid grid-cols-11 gap-1">
        {Array.from({ length: 11 }, (_, n) => (
          <label key={n} className="cursor-pointer">
            <input type="radio" name={name} value={n} required={required} className="peer sr-only" />
            <span className={`grid h-10 place-items-center rounded-md border text-sm font-medium peer-checked:text-white peer-focus-visible:ring-2 ${
              n <= 6 ? "border-red-200 peer-checked:bg-red-600" : n <= 8 ? "border-amber-200 peer-checked:bg-amber-500" : "border-green-200 peer-checked:bg-green-600"}`}>{n}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
