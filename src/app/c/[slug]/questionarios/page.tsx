import Link from "next/link";
import { Card, Empty, NoAccess, Notice, PageHeader, Pill, buttonClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

export const metadata = { title: "Questionários" };

type Row = { id: string; name: string; status: string; required: boolean; sensitivity: string; current_version_id: string | null; questionnaire_versions: { id: string; version: number | null; status: string }[] };

// Questionários: coleta estruturada de informações (PAR-Q, anamnese, ficha cadastral, termos). Um menu só; Modelos, Respostas e Pendências
// são áreas desta mesma tela. As respostas exigem uma permissão à parte (podem ter dados de saúde) e nunca vão para a IA nem para o Cérebro.
export default async function Questionarios({ params, searchParams }: PageProps<"/c/[slug]/questionarios">) {
  const { slug } = await params;
  const sp = await searchParams;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  const canModels = hasPerm(perms, "questionarios"), canAnswers = hasPerm(perms, "questionarios_respostas");
  if (!canModels && !canAnswers) return <NoAccess area="Questionários" moduleOff={await permBlockedByModule(client.id, "questionarios", "tela")} />;
  const aba = sp.aba === "respostas" && canAnswers ? "respostas" : sp.aba === "pendencias" && canModels ? "pendencias" : canModels ? "modelos" : "respostas";
  const supabase = await createClient();
  const tab = (key: string, label: string, show: boolean) => show && (
    <Link key={key} href={`/c/${slug}/questionarios?aba=${key}`} aria-current={aba === key ? "page" : undefined}
      className={`whitespace-nowrap px-3 py-2 text-sm ${aba === key ? "border-b-2 border-accent font-semibold" : "text-muted hover:text-ink"}`}>{label}</Link>
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Questionários" subtitle="Coleta de informações dos seus clientes: modelos reutilizáveis, versões, respostas e pendências."
        actions={canModels ? <Link href={`/c/${slug}/questionarios/novo`} className={buttonClass}>Novo questionário</Link> : undefined} />
      <Notice message={typeof sp.aviso === "string" ? sp.aviso : undefined} />
      <nav aria-label="Áreas dos questionários" className="flex gap-1 overflow-x-auto border-b border-line">
        {tab("modelos", "Modelos", canModels)}{tab("respostas", "Respostas", canAnswers)}{tab("pendencias", "Pendências", canModels)}
      </nav>
      {aba === "modelos" && <Models slug={slug} clientId={client.id} supabase={supabase} />}
      {aba === "respostas" && <Answers slug={slug} clientId={client.id} supabase={supabase} />}
      {aba === "pendencias" && <Pendencies slug={slug} clientId={client.id} supabase={supabase} />}
    </div>
  );
}

type Db = Awaited<ReturnType<typeof createClient>>;

async function Models({ slug, clientId, supabase }: { slug: string; clientId: string; supabase: Db }) {
  const { data } = await supabase.from("questionnaires").select("id, name, status, required, sensitivity, current_version_id, questionnaire_versions!questionnaire_versions_questionnaire_id_fkey(id, version, status)").eq("client_id", clientId).order("created_at", { ascending: false });
  const rows = (data ?? []) as unknown as Row[];
  if (rows.length === 0) return <Card><Empty>Nenhum questionário ainda. Crie o primeiro para coletar, por exemplo, uma ficha cadastral ou um PAR-Q.</Empty></Card>;
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {rows.map((q) => {
        const current = q.questionnaire_versions.find((v) => v.id === q.current_version_id);
        const hasDraft = q.questionnaire_versions.some((v) => v.status === "rascunho");
        return (
          <li key={q.id}>
            <Link href={`/c/${slug}/questionarios/${q.id}`} className="flex h-full flex-col gap-2 rounded-xl border border-line bg-surface p-4 text-sm shadow-sm hover:border-accent">
              <span className="font-medium">{q.name}</span>
              <span className="flex flex-wrap gap-1.5">
                <Pill tone={q.status === "ativo" ? "ok" : "muted"}>{q.status === "ativo" ? "Ativo" : "Arquivado"}</Pill>
                <Pill tone={current ? "brand" : "warn"}>{current ? `Versão ${current.version}` : "Sem versão publicada"}</Pill>
                {hasDraft && current && <Pill tone="muted">Rascunho da próxima</Pill>}
                {q.required && <Pill tone="warn">Obrigatório</Pill>}
                {q.sensitivity === "saude" && <Pill tone="bad">Dados de saúde</Pill>}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// Lista de respostas: só quem respondeu, quando e em qual versão. O CONTEÚDO das respostas só aparece ao abrir uma resposta.
async function Answers({ slug, clientId, supabase }: { slug: string; clientId: string; supabase: Db }) {
  const { data } = await supabase.from("questionnaire_responses")
    .select("id, created_at, contact_id, questionnaire_id, contacts:contacts!questionnaire_responses_contact_id_fkey(name), questionnaires:questionnaires!questionnaire_responses_questionnaire_id_fkey(name), questionnaire_versions:questionnaire_versions!questionnaire_responses_version_id_fkey(version)")
    .eq("client_id", clientId).order("created_at", { ascending: false }).limit(100);
  const rows = (data ?? []) as unknown as { id: string; created_at: string; contact_id: string; contacts: { name: string | null } | null; questionnaire_id: string; questionnaires: { name: string } | null; questionnaire_versions: { version: number | null } | null }[];
  if (rows.length === 0) return <Card><Empty>Ainda não há respostas.</Empty></Card>;
  return (
    <Card title="Respostas recebidas" note="as mais recentes primeiro">
      <ul className="divide-y divide-line text-sm">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/c/${slug}/questionarios/${r.questionnaire_id}/respostas/${r.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 hover:text-accent">
              <span><b className="font-medium">{r.contacts?.name ?? "Contato"}</b> <span className="text-muted">· {r.questionnaires?.name ?? "Questionário"}</span></span>
              <span className="flex items-center gap-2 text-xs text-muted"><Pill tone="muted">Versão {r.questionnaire_versions?.version ?? "?"}</Pill>{formatDay(r.created_at)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

async function Pendencies({ slug, clientId, supabase }: { slug: string; clientId: string; supabase: Db }) {
  const { data } = await supabase.from("questionnaire_assignments")
    .select("id, status, origin, created_at, contact_id, contacts:contacts!questionnaire_assignments_contact_id_fkey(name), questionnaires:questionnaires!questionnaire_assignments_questionnaire_id_fkey(name)")
    .eq("client_id", clientId).in("status", ["pendente", "enviado"]).order("created_at", { ascending: false }).limit(200);
  const rows = (data ?? []) as unknown as { id: string; status: string; origin: string; created_at: string; contact_id: string; contacts: { name: string | null } | null; questionnaires: { name: string } | null }[];
  if (rows.length === 0) return <Card><Empty>Nenhuma pendência aberta. Em um questionário obrigatório, use “Gerar pendências” para criar uma para cada contato que ainda não respondeu.</Empty></Card>;
  return (
    <Card title="Pendências abertas" note="o contato ainda não respondeu">
      <ul className="divide-y divide-line text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <Link href={`/c/${slug}/contatos/${r.contact_id}`} className="hover:text-accent"><b className="font-medium">{r.contacts?.name ?? "Contato"}</b> <span className="text-muted">· {r.questionnaires?.name ?? "Questionário"}</span></Link>
            <span className="flex items-center gap-2 text-xs text-muted"><Pill tone={r.status === "enviado" ? "brand" : "bad"}>{r.status === "enviado" ? "Enviado" : "Pendente"}</Pill>{r.origin === "obrigatorio" && <Pill tone="warn">Obrigatório</Pill>}{formatDay(r.created_at)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
