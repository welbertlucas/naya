import { notFound } from "next/navigation";
import { Card, NoAccess, PageHeader, Pill } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay, formatTime } from "@/lib/format";
import { formatBrPhone } from "@/lib/phone";
import { answerLabel, normalizeQuestions } from "@/lib/questionnaire-rules";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

export const metadata = { title: "Resposta" };

// Uma resposta, exatamente como foi dada: as perguntas são as da VERSÃO que a pessoa viu (congelada), não as da versão atual.
// Exige "questionarios_respostas". Nada daqui é registrado em log nem enviado a provedor de IA.
export default async function ResponsePage({ params }: PageProps<"/c/[slug]/questionarios/[id]/respostas/[rid]">) {
  const { slug, id, rid } = await params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "questionarios_respostas")) return <NoAccess area="Respostas dos questionários" moduleOff={await permBlockedByModule(client.id, "questionarios_respostas", "tela")} />;
  const supabase = await createClient();
  const { data: r } = await supabase.from("questionnaire_responses")
    .select("id, created_at, contact_id, questionnaire_id, version_id, contacts:contacts!questionnaire_responses_contact_id_fkey(name, phone, email)").eq("id", rid).eq("questionnaire_id", id).eq("client_id", client.id).maybeSingle();
  if (!r) notFound();
  const [{ data: version }, { data: answers }, { data: acceptance }, { data: q }] = await Promise.all([
    supabase.from("questionnaire_versions").select("version, title, questions, acceptance_required").eq("id", r.version_id).maybeSingle(),
    supabase.from("questionnaire_answers").select("question_key, value").eq("response_id", rid),
    supabase.from("questionnaire_acceptances").select("acceptance_text, accepted_at, ip, user_agent, method, signature_provider").eq("response_id", rid).maybeSingle(),
    supabase.from("questionnaires").select("name").eq("id", id).maybeSingle(),
  ]);
  const contact = r.contacts as unknown as { name: string | null; phone: string | null; email: string | null } | null; // identidade vem do cadastro do contato
  const byKey = new Map((answers ?? []).map((a) => [a.question_key as string, a.value]));
  const questions = normalizeQuestions(version?.questions);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Questionários", href: `/c/${slug}/questionarios?aba=respostas` }, { label: q?.name ?? "Questionário" }]} title={contact?.name ?? "Resposta"}
        pill={<Pill tone="muted">Versão {version?.version ?? "?"}</Pill>}
        subtitle={`${formatDay(r.created_at)} às ${formatTime(r.created_at)}${contact?.phone ? ` · ${formatBrPhone(contact.phone)}` : ""}${contact?.email ? ` · ${contact.email}` : ""}`} />
      <Card title={version?.title || "Respostas"} note="as perguntas são as da versão que a pessoa viu">
        <dl className="flex flex-col divide-y divide-line text-sm">
          {questions.map((qq) => (
            <div key={qq.key} className="flex flex-col gap-0.5 py-2.5">
              <dt className="text-muted">{qq.text}</dt>
              <dd className="whitespace-pre-wrap font-medium">{byKey.has(qq.key) ? answerLabel(byKey.get(qq.key)) || "—" : <span className="font-normal text-muted">Sem resposta</span>}</dd>
            </div>
          ))}
        </dl>
      </Card>
      {version?.acceptance_required && (
        <Card title="Registro de aceite" note="guardado separado da resposta; não é assinatura eletrônica qualificada">
          {acceptance ? (
            <dl className="grid grid-cols-1 gap-2 text-sm md:grid-cols-2">
              <div className="md:col-span-2"><dt className="text-muted">Texto aceito (exato)</dt><dd className="whitespace-pre-wrap rounded-lg bg-ground p-2">{acceptance.acceptance_text}</dd></div>
              <div><dt className="text-muted">Data e hora</dt><dd>{formatDay(acceptance.accepted_at)} às {formatTime(acceptance.accepted_at)}</dd></div>
              <div><dt className="text-muted">Método</dt><dd>Confirmação marcada na página{acceptance.signature_provider ? ` · ${acceptance.signature_provider}` : ""}</dd></div>
              <div><dt className="text-muted">IP</dt><dd>{acceptance.ip ?? "—"}</dd></div>
              <div><dt className="text-muted">Dispositivo</dt><dd className="break-words text-xs">{acceptance.user_agent ?? "—"}</dd></div>
            </dl>
          ) : <p className="text-sm text-muted">Sem registro de aceite.</p>}
        </Card>
      )}
    </div>
  );
}
