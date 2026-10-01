import { saveAutomationText, toggleAutomation } from "./actions";
import { buttonClass, Card, Field, inputClass, NoAccess, Notice, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

type Automation = { id: string; kind: string; active: boolean; steps: { text?: string }[] | null };

const META: Record<string, { name: string; description: string; variables: string[] }> = {
  lembrete: {
    name: "Lembrete 2h antes",
    description: "Manda uma mensagem 2h antes do horário marcado, lembrando o cliente — só se o agendamento continuar marcado/confirmado e dentro do horário permitido.",
    variables: ["primeiro_nome", "hora", "servico", "profissional"],
  },
  confirmacao: {
    name: "Confirmação 24h antes",
    description: "Pergunta se o cliente confirma a presença 24h antes do horário. Agendamentos com menos de 24h de antecedência não recebem esta pergunta, só o lembrete.",
    variables: ["primeiro_nome", "hora", "servico", "profissional"],
  },
  encerramento: {
    name: "Encerramento por inatividade",
    description: "Avisa o cliente 20 minutos depois da última mensagem sem resposta, e encerra a conversa 15 minutos depois se ele continuar sem responder.",
    variables: ["primeiro_nome"],
  },
  nps: {
    name: "Pesquisa de satisfação (NPS)",
    description: "Manda o link da pesquisa 15 minutos depois que a conversa é encerrada (ou depois que o agendamento pendente é resolvido). No máximo uma pesquisa por cliente a cada 30 dias.",
    variables: ["primeiro_nome", "link"],
  },
};
const ORDER = ["lembrete", "confirmacao", "encerramento", "nps"];

export default async function AutomacoesPage({ params, searchParams }: PageProps<"/c/[slug]/automacoes">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Automações" />;
  const supabase = await createClient();
  const { data: rows } = await supabase.from("automations").select("id, kind, active, steps")
    .eq("client_id", client.id).in("kind", ["falta_deteccao", "lembrete", "confirmacao", "encerramento", "nps"]);
  const byKind = (kind: string) => (rows ?? []).find((r) => r.kind === kind) as Automation | undefined;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Automações" subtitle="Mensagens automáticas que a Naya manda sozinha, por horário e por evento da conversa." />
      <Notice message={aviso} />

      <Card title="Detecção de falta" note="sempre ativa">
        <div className="flex items-center gap-2 text-sm">
          <span className="size-2.5 rounded-full bg-ok" />
          <span>Identifica automaticamente quando um cliente falta a um horário marcado e corrige o status.</span>
        </div>
        <p className="text-xs text-muted">Roda sempre, para toda empresa — não é configurável.</p>
      </Card>

      {ORDER.map((kind) => {
        const meta = META[kind];
        const a = byKind(kind);
        if (!a) {
          return (
            <Card key={kind} title={meta.name}>
              <p className="text-sm text-muted">Ainda não configurada para esta empresa.</p>
            </Card>
          );
        }
        const text = a.steps?.[0]?.text ?? "";
        return (
          <Card
            key={kind}
            title={meta.name}
            actions={
              <form action={toggleAutomation}>
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="id" value={a.id} />
                <input type="hidden" name="active" value={String(!a.active)} />
                <button className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-ground">{a.active ? "Desativar" : "Ativar"}</button>
              </form>
            }
          >
            <div className="flex items-center gap-2 text-sm">
              <span className={`size-2.5 rounded-full ${a.active ? "bg-ok" : "bg-muted"}`} />
              <span>{a.active ? "Ativa" : "Inativa"}</span>
            </div>
            <p className="text-sm text-muted">{meta.description}</p>
            <form action={saveAutomationText} className="flex flex-col gap-2">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="id" value={a.id} />
              <Field label={`Mensagem (use ${meta.variables.map((v) => `{${v}}`).join(", ")})`}>
                <textarea name="text" rows={4} required defaultValue={text} className={inputClass} />
              </Field>
              <button className={`${buttonClass} self-start`}>Salvar mensagem</button>
            </form>
          </Card>
        );
      })}
    </div>
  );
}
