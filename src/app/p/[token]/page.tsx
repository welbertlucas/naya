import { notFound } from "next/navigation";
import { submitSurveyResponse } from "./actions";
import { brandVars } from "@/lib/brand-kit";
import { getBrand } from "@/lib/brand-kit-data";
import { acceptsResponses } from "@/lib/survey-rules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Pesquisa", robots: { index: false } };

type Question = { id: string; type: string; text: string; description: string | null; options: string[] | null; required: boolean };

// Página pública de uma pesquisa (extensão do NPS): a MESMA página serve a resposta real (convite individual
// ou link/QR anônimo) e o preview "visualizar como cliente" do painel — de propósito, pra nunca divergir do
// que o cliente realmente vê. Sem login, mobile-first, igual /pesquisa/[token] (NPS tradicional) já é hoje.
export default async function PublicSurveyPage({ params, searchParams }: PageProps<"/p/[token]">) {
  const { token } = await params;
  const { enviado, preview } = await searchParams;
  if (!/^[0-9a-f]{64}$/.test(token)) notFound();
  const admin = createAdminClient();

  const { data: invite } = await admin.from("survey_invites")
    .select("id, survey_id, client_id, answered_at, contact_id, contacts:contacts!survey_invites_contact_id_fkey(name)")
    .eq("token", token).maybeSingle();

  let surveyId: string, clientId: string, isPreview = false;
  const answeredAlready = !!invite?.answered_at;
  const firstName = (invite?.contacts as unknown as { name: string | null } | null)?.name?.split(" ")[0] ?? null;

  if (invite) {
    surveyId = invite.survey_id; clientId = invite.client_id;
  } else {
    const { data: survey } = await admin.from("surveys").select("id, client_id, mode").eq("token", token).maybeSingle();
    if (!survey) notFound();
    isPreview = preview === "1";
    if (!isPreview && survey.mode !== "anonima") notFound(); // link direto da pesquisa sem convite só funciona em modo anônimo (ou como preview)
    if (isPreview) {
      const session = await createClient();
      const { data: allowed } = await session.rpc("has_perm", { target: survey.client_id, perm: "nps" });
      if (!allowed) notFound();
    }
    surveyId = survey.id; clientId = survey.client_id;
  }

  const [{ data: survey }, { data: questions }, { count: responseCount }] = await Promise.all([
    admin.from("surveys").select("name, thank_you_text, status, expires_at, max_responses").eq("id", surveyId).maybeSingle(),
    admin.from("survey_questions").select("id, type, text, description, options, required").eq("survey_id", surveyId).order("sort"),
    admin.from("survey_responses").select("id", { count: "exact", head: true }).eq("survey_id", surveyId),
  ]);
  if (!survey) notFound();
  const { data: client } = await admin.from("clients").select("name").eq("id", clientId).maybeSingle();
  const brand = await getBrand(clientId, true);
  const shell = (children: React.ReactNode) => (
    <main className="min-h-screen px-4 py-8" style={{ ...brandVars(brand), background: "var(--b-light)", color: "var(--b-dark)" }}>
      <div className="mx-auto flex max-w-lg flex-col gap-6 rounded-3xl bg-white p-6 shadow-sm">
        {isPreview && <p className="rounded-lg bg-ground px-3 py-1.5 text-center text-xs font-medium text-muted">Prévia — assim o cliente vai ver. Respostas aqui não são salvas.</p>}
        {children}
      </div>
    </main>
  );

  if (answeredAlready || enviado) {
    return shell(
      <div className="flex flex-col gap-3 text-center">
        <span className="text-4xl">💜</span>
        <p className="text-sm opacity-80">{survey.thank_you_text}</p>
      </div>,
    );
  }

  const accept = isPreview ? { ok: true as const } : acceptsResponses(survey, responseCount ?? 0);
  if (!accept.ok) return shell(<div className="flex flex-col gap-3 text-center"><span className="text-4xl">🙏</span><p className="text-sm opacity-80">{accept.reason}</p></div>);

  return shell(
    <>
      <header className="flex flex-col gap-1">
        <p className="text-xs font-semibold uppercase tracking-wider opacity-70">{client?.name}</p>
        <h1 className="text-2xl font-bold">{survey.name}</h1>
        {firstName && !isPreview && <p className="text-sm opacity-70">Oi, {firstName}! Leva menos de 1 minuto.</p>}
      </header>
      <form action={submitSurveyResponse} className="flex flex-col gap-6">
        <input type="hidden" name="token" value={token} />
        {isPreview && <input type="hidden" name="preview" value="1" />}
        {((questions ?? []) as Question[]).map((q) => <Question key={q.id} q={q} />)}
        <button className="rounded-xl px-4 py-3 font-semibold text-white" style={{ background: "var(--b-primary)" }}>Enviar</button>
      </form>
    </>,
  );
}

function Question({ q }: { q: Question }) {
  const name = `q_${q.id}`;
  const req = q.required;
  const label = (
    <legend className="mb-2 text-sm font-medium">{q.text}{req && <span className="text-red-600"> *</span>}</legend>
  );
  if (q.type === "nps" || q.type === "escala_1_5") {
    const n = q.type === "nps" ? 11 : 5;
    const start = q.type === "nps" ? 0 : 1;
    // Faixa de cor (detrator/passivo/promotor) na borda não marcada: mesma leitura rápida da Visão geral do NPS.
    const zone = (v: number) => (q.type === "escala_1_5" ? "neutral" : v <= 6 ? "bad" : v <= 8 ? "warn" : "ok");
    const ZONE_BORDER: Record<string, string> = { bad: "border-bad/30", warn: "border-warn/30", ok: "border-ok/30", neutral: "border-line" };
    return (
      <fieldset className="flex flex-col gap-2">
        {label}
        {q.description && <p className="-mt-1 mb-1 text-xs opacity-70">{q.description}</p>}
        <div className={`grid gap-1 ${q.type === "nps" ? "grid-cols-11" : "grid-cols-5"}`}>
          {Array.from({ length: n }, (_, i) => start + i).map((v) => (
            <label key={v} className="cursor-pointer">
              <input type="radio" name={name} value={v} required={req} className="peer sr-only" />
              <span className={`grid h-10 place-items-center rounded-md border text-sm font-medium peer-checked:border-transparent peer-checked:bg-[var(--b-primary)] peer-checked:text-white ${ZONE_BORDER[zone(v)]}`}>{v}</span>
            </label>
          ))}
        </div>
        {q.type === "nps" && (
          <div className="flex justify-between text-xs opacity-60"><span>Pouco provável</span><span>Muito provável</span></div>
        )}
      </fieldset>
    );
  }
  if (q.type === "sim_nao") {
    return (
      <fieldset className="flex flex-col gap-2">
        {label}
        <div className="flex gap-3">
          {[["true", "Sim"], ["false", "Não"]].map(([v, l]) => (
            <label key={v} className="flex flex-1 cursor-pointer items-center justify-center rounded-xl border border-line py-3 text-sm font-medium has-[:checked]:border-transparent has-[:checked]:bg-[var(--b-primary)] has-[:checked]:text-white">
              <input type="radio" name={name} value={v} required={req} className="sr-only" />{l}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  if (q.type === "escolha_unica" || q.type === "multipla_escolha") {
    const multi = q.type === "multipla_escolha";
    return (
      <fieldset className="flex flex-col gap-2">
        {label}
        <div className="flex flex-col gap-2">
          {(q.options ?? []).map((opt) => (
            <label key={opt} className="flex cursor-pointer items-center gap-2 rounded-xl border border-line px-3 py-2.5 text-sm has-[:checked]:border-[var(--b-primary)] has-[:checked]:bg-[var(--b-light)]">
              <input type={multi ? "checkbox" : "radio"} name={name} value={opt} required={req && !multi} />{opt}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <label className="flex flex-col gap-1 text-sm">
      {q.text}{req && <span className="text-red-600"> *</span>}
      {q.description && <span className="text-xs opacity-70">{q.description}</span>}
      <textarea name={name} rows={3} maxLength={1000} required={req} className="rounded-lg border border-black/15 px-3 py-2 text-base" />
    </label>
  );
}
