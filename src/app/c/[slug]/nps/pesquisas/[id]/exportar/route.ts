import { todayISO, toCsv } from "@/lib/csv";
import { exportGate, logExport } from "@/lib/export-access";

// Planilha das respostas de uma pesquisa personalizada: uma linha por resposta, uma coluna por pergunta —
// mesmo padrão de exportação já usado em relatorios/exportar e contatos/modelo.
export async function GET(_request: Request, ctx: RouteContext<"/c/[slug]/nps/pesquisas/[id]/exportar">) {
  const { slug, id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Pesquisa não encontrada", { status: 404 });
  const gate = await exportGate(slug, "nps"); // permissão de Satisfação + "exportar_dados"
  if (gate instanceof Response) return gate;
  const supabase = gate.supabase;
  const client = { id: gate.clientId };

  const { data: survey } = await supabase.from("surveys").select("name").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!survey) return new Response("Pesquisa não encontrada", { status: 404 });

  const [{ data: questions }, { data: responses }] = await Promise.all([
    supabase.from("survey_questions").select("id, text, sort").eq("survey_id", id).order("sort"),
    supabase.from("survey_responses")
      .select("id, created_at, survey_invites:survey_invites!survey_responses_invite_id_fkey(contacts:contacts!survey_invites_contact_id_fkey(name, phone))")
      .eq("survey_id", id).order("created_at"),
  ]);
  const responseIds = (responses ?? []).map((r) => r.id);
  const { data: answers } = responseIds.length
    ? await supabase.from("survey_answers").select("response_id, question_id, value").in("response_id", responseIds)
    : { data: [] as { response_id: string; question_id: string; value: Record<string, unknown> }[] };
  const byResponse = new Map<string, Map<string, Record<string, unknown>>>();
  for (const a of answers ?? []) {
    if (!byResponse.has(a.response_id)) byResponse.set(a.response_id, new Map());
    byResponse.get(a.response_id)!.set(a.question_id, a.value as Record<string, unknown>);
  }
  const fmt = (v: Record<string, unknown> | undefined) => {
    if (!v) return "";
    if (v.score !== undefined) return String(v.score);
    if (v.option !== undefined) return String(v.option);
    if (v.options !== undefined) return (v.options as string[]).join(", ");
    if (v.bool !== undefined) return v.bool ? "Sim" : "Não";
    if (v.text !== undefined) return String(v.text);
    return "";
  };

  const header = ["Data", "Contato", "Telefone", ...(questions ?? []).map((q) => q.text)];
  const rows = (responses ?? []).map((r) => {
    const invite = r.survey_invites as unknown as { contacts: { name: string | null; phone: string | null } | null } | null;
    const contact = invite?.contacts ?? null;
    const answersByQuestion = byResponse.get(r.id);
    return [
      new Date(r.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }),
      contact?.name ?? "Anônimo",
      contact?.phone ?? "",
      ...(questions ?? []).map((q) => fmt(answersByQuestion?.get(q.id))),
    ];
  });

  const fileName = `respostas-${survey.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${todayISO()}.csv`;
  const logged = await logExport(gate, { dataset: "satisfacao:pesquisa", scope: "todos", count: rows.length, fields: header, filters: { pesquisa: id }, fileName });
  if (!logged) return new Response("Não foi possível registrar a exportação. Tente de novo.", { status: 500 });
  return new Response(toCsv([header, ...rows]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
