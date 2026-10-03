import type { Metadata } from "next";
import { submitQuestionnaire } from "./actions";
import { acceptsAnswers, assignmentState, normalizeQuestions, type Question } from "@/lib/questionnaire-rules";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Formulário", robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  dados: "Confira os campos: alguma resposta está faltando ou não é válida.",
  aceite: "Para enviar, marque a confirmação da declaração.",
  limite: "Recebemos muitas respostas em pouco tempo. Tente de novo em alguns minutos.",
  falha: "Não foi possível enviar agora. Tente de novo em instantes.",
};

const input = "w-full rounded-lg border border-line bg-white px-3 py-2 text-base";

function Field({ q }: { q: Question }) {
  const name = `q_${q.key}`;
  switch (q.type) {
    case "texto_curto": return <input name={name} required={q.required} maxLength={200} className={input} />;
    case "texto_longo": return <textarea name={name} required={q.required} maxLength={3000} rows={4} className={input} />;
    case "numero": return <input name={name} type="number" step="any" required={q.required} className={input} />;
    case "data": return <input name={name} type="date" required={q.required} className={input} />;
    case "sim_nao": return (
      <span className="flex gap-5">{[["sim", "Sim"], ["nao", "Não"]].map(([v, l]) => <label key={v} className="flex items-center gap-2"><input type="radio" name={name} value={v} required={q.required} /> {l}</label>)}</span>
    );
    case "escala_1_5": return (
      <span className="flex gap-4">{[1, 2, 3, 4, 5].map((n) => <label key={n} className="flex items-center gap-1.5"><input type="radio" name={name} value={n} required={q.required} /> {n}</label>)}</span>
    );
    case "escolha_unica": return (
      <span className="flex flex-col gap-1.5">{q.options.map((o) => <label key={o} className="flex items-center gap-2"><input type="radio" name={name} value={o} required={q.required} /> {o}</label>)}</span>
    );
    case "multipla_escolha": return (
      <span className="flex flex-col gap-1.5">{q.options.map((o) => <label key={o} className="flex items-center gap-2"><input type="checkbox" name={name} value={o} /> {o}</label>)}</span>
    );
  }
}

// Página pública (sem login) do questionário, aberta pelo LINK INDIVIDUAL de um contato (código impossível de adivinhar). O link pertence a uma
// atribuição (contato + questionário + versão) e vale para uma única resposta: o formulário nunca pede nome, telefone ou e-mail, porque a
// pessoa já é um contato da empresa. Mostra a versão da atribuição e guarda qual versão foi mostrada.
export default async function PublicQuestionnaire({ params, searchParams }: PageProps<"/q/[token]">) {
  const { token } = await params;
  const sp = await searchParams;
  const unavailable = (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-5 py-10 text-center"><p className="text-lg font-medium">Este formulário não está disponível.</p><p className="mt-2 text-sm text-muted">Peça um novo link a quem enviou.</p></main>
  );
  if (!/^[0-9a-f]{64}$/.test(token)) return unavailable;

  const admin = createAdminClient();
  const { data: assignment } = await admin.from("questionnaire_assignments").select("id, status, expires_at, questionnaire_id, version_id").eq("token", token).maybeSingle();
  if (!assignment) return unavailable;
  const state = assignmentState({ status: assignment.status, expiresAt: assignment.expires_at }, new Date());
  if (state === "indisponivel") return unavailable;
  const { data: q } = await admin.from("questionnaires").select("id, client_id, name, status, current_version_id").eq("id", assignment.questionnaire_id).maybeSingle();
  if (!q || !acceptsAnswers({ status: q.status, currentVersionId: q.current_version_id })) return unavailable;
  const [{ data: v }, { data: company }] = await Promise.all([
    admin.from("questionnaire_versions").select("id, title, intro, thank_you_text, questions, acceptance_required, acceptance_text").eq("id", assignment.version_id).eq("status", "publicada").maybeSingle(),
    admin.from("clients").select("name").eq("id", q.client_id).maybeSingle(),
  ]);
  if (!v) return unavailable;

  if (sp.enviado === "1" || state === "respondida") {
    return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-5 py-10 text-center"><p className="text-xl font-semibold">{state === "respondida" && sp.enviado !== "1" ? "Este formulário já foi respondido." : v.thank_you_text}</p><p className="mt-2 text-sm text-muted">{company?.name}</p></main>;
  }
  const questions = normalizeQuestions(v.questions);
  const error = typeof sp.erro === "string" ? ERRORS[sp.erro] : null;

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-6 px-5 py-8">
      <header className="flex flex-col gap-1"><p className="text-sm text-muted">{company?.name}</p><h1 className="font-display text-2xl font-bold">{v.title || q.name}</h1>{v.intro && <p className="whitespace-pre-wrap text-sm text-muted">{v.intro}</p>}</header>
      {error && <p role="alert" className="rounded-lg bg-bad-soft px-4 py-2.5 text-sm text-bad">{error}</p>}
      <form action={submitQuestionnaire} className="flex flex-col gap-5">
        <input type="hidden" name="token" value={token} /><input type="hidden" name="version_id" value={v.id} />
        {/* Armadilha para robôs: pessoas não veem nem preenchem. */}
        <input name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
        {questions.map((qq, i) => (
          <div key={qq.key} className="flex flex-col gap-1.5 text-sm">
            <label className="font-medium" htmlFor={`q_${qq.key}`}>{i + 1}. {qq.text}{qq.required && <span className="text-bad"> *</span>}</label>
            {qq.description && <p className="text-xs text-muted">{qq.description}</p>}
            <Field q={qq} />
          </div>
        ))}
        {v.acceptance_required && (
          <label className="flex items-start gap-3 rounded-xl border border-line bg-white p-4 text-sm">
            <input type="checkbox" name="aceite" required className="mt-1" />
            <span className="whitespace-pre-wrap">{v.acceptance_text}</span>
          </label>
        )}
        <button className="rounded-xl bg-accent px-5 py-3 text-base font-semibold text-white hover:bg-accent-ink">Enviar</button>
        <p className="text-xs text-muted">Suas respostas ficam com {company?.name ?? "a empresa"} e são usadas só para o seu atendimento.</p>
      </form>
    </main>
  );
}
