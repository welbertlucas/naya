import { notFound } from "next/navigation";
import { submitSurveyResponse } from "./actions";
import { SurveyWizard } from "@/components/survey-wizard";
import { brandFontsHref, brandVars } from "@/lib/brand-kit";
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
    <main className="min-h-screen px-4 py-8" style={{ ...brandVars(brand), background: "var(--b-light)", fontFamily: "var(--b-font)", color: "var(--b-dark)" }}>
      {/* eslint-disable-next-line @next/next/no-css-tags */}
      {brandFontsHref([brand.fontHeading, brand.fontBody]) && <link rel="stylesheet" href="/fonts/fonts.css" />}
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

  const list = (questions ?? []) as Question[];
  return shell(
    <>
      <form action={submitSurveyResponse} className="flex min-h-[55vh] flex-1 flex-col">
        <input type="hidden" name="token" value={token} />
        {isPreview && <input type="hidden" name="preview" value="1" />}
        <SurveyWizard
          questions={list}
          submitLabel="Enviar"
          brand={<span className="flex items-center gap-2"><span className="size-6 shrink-0 rounded-full" style={{ background: "var(--b-primary)" }} aria-hidden /><span className="text-sm font-semibold opacity-80">{client?.name}</span></span>}
          greeting={firstName && !isPreview ? `Oi, ${firstName}! Leva menos de 1 minuto.` : null}
        />
      </form>
    </>,
  );
}
