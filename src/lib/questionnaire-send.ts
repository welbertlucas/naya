import { isVia, MAX_RECIPIENTS, viaProblem, type Via } from "@/lib/questionnaire-rules";

// REGRAS DE VERSÃO: a versão que foi entregue a um contato é imutável para aquele envio (o banco também impede). Reenviar a mesma versão reaproveita
// o mesmo link (lembrete). Se saiu versão nova, um envio que já foi entregue (WhatsApp/e-mail enviado, link copiado) NÃO muda de versão: abre-se um
// NOVO envio para a versão nova e o anterior fica no histórico (cancelado, com a ligação para o novo). Só um envio que nunca saiu da Naya pode
// passar para a versão atual. Copiar o link não conta como "enviado" (o estado continua Pendente); só fica registrado que foi copiado.
// Envio de um questionário a um CONTATO EXISTENTE (a partir da ficha do contato ou da tela do questionário: os dois caminhos chamam isto).
// Cria (ou reaproveita) a atribuição contato + questionário + versão, gera o link individual e entrega pelo canal escolhido, dentro da Naya.
// Só ESTADO e link passam por aqui, nunca respostas. Dependências injetadas (banco, WhatsApp, e-mail) para testar sem rede.
type Q = { select: (c: string) => Q; eq: (c: string, v: unknown) => Q; in: (c: string, v: unknown[]) => Q; maybeSingle: () => Promise<{ data: Record<string, unknown> | null }>; single: () => Promise<{ data: Record<string, unknown> | null; error?: unknown }>; insert: (v: Record<string, unknown>) => Q; update: (v: Record<string, unknown>) => Q };
export type Db = { from: (t: string) => Q };

export type SendDeps = {
  db: Db; clientId: string; clientName: string; siteUrl: string; who: string;
  hasWhatsapp: (contactId: string) => Promise<boolean>;
  sendWhatsapp: (contactId: string, text: string) => Promise<{ ok: boolean; error?: string }>;
  sendEmail: (to: string, name: string | null, subject: string, html: string, text: string) => Promise<{ ok: boolean; error?: string; from?: { own: boolean; address: string } }>;
};
export type SendResult = { ok: true; link: string; message: string; assignmentId: string } | { ok: false; message: string; link?: string };

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function sendQuestionnaire(deps: SendDeps, input: { contactIds: string[]; questionnaireId: string; via: unknown }): Promise<SendResult> {
  const { db } = deps;
  if (!isVia(input.via)) return { ok: false, message: "Escolha como enviar: WhatsApp, e-mail ou copiar o link." };
  const via: Via = input.via;
  const contactIds = [...new Set(input.contactIds)].slice(0, MAX_RECIPIENTS);
  if (contactIds.length === 0) return { ok: false, message: "Selecione o contato." };
  const contactId = contactIds[0];

  const { data: q } = await db.from("questionnaires").select("id, name, status, current_version_id").eq("id", input.questionnaireId).eq("client_id", deps.clientId).maybeSingle();
  if (!q || q.status !== "ativo" || !q.current_version_id) return { ok: false, message: "Esse questionário não está ativo e publicado." };
  const { data: contact } = await db.from("contacts").select("id, name, email, opted_out_at").eq("id", contactId).eq("client_id", deps.clientId).maybeSingle();
  if (!contact) return { ok: false, message: "Contato não encontrado." };
  const problem = viaProblem(via, { email: (contact.email as string | null) ?? null, optedOut: !!contact.opted_out_at, hasWhatsapp: via === "whatsapp" ? await deps.hasWhatsapp(contactId) : true });
  if (problem) return { ok: false, message: problem };

  const { data: ver } = await db.from("questionnaire_versions").select("id, version").eq("id", q.current_version_id as string).maybeSingle();
  const currentVersion = (ver?.version as number | undefined) ?? null;
  type Open = { id: string; token: string; version_id: string; status: string; sent_at: string | null; link_copied_at: string | null };
  const { data: openRow } = await db.from("questionnaire_assignments").select("id, token, version_id, status, sent_at, link_copied_at").eq("questionnaire_id", input.questionnaireId).eq("contact_id", contactId).in("status", ["pendente", "enviado"]).maybeSingle();
  const open = openRow as unknown as Open | null;
  let a: { id: string; token: string } | null = null;
  let note = "";
  const create = async () => (await db.from("questionnaire_assignments").insert({ client_id: deps.clientId, questionnaire_id: input.questionnaireId, version_id: q.current_version_id, contact_id: contactId, status: "pendente", origin: "manual", created_by_name: deps.who }).select("id, token").single()).data as { id: string; token: string } | null;
  if (open && open.version_id === q.current_version_id) a = open; // mesma versão: reaproveita o link (lembrete)
  else if (open && open.status === "pendente" && !open.sent_at && !open.link_copied_at) { // nunca saiu da Naya: ainda pode ir para a versão atual
    await db.from("questionnaire_assignments").update({ version_id: q.current_version_id }).eq("id", open.id);
    a = open;
  } else {
    if (open) { // já foi entregue (ou o link foi copiado): a versão dele não muda; abre um novo envio e preserva o histórico
      await db.from("questionnaire_assignments").update({ status: "cancelado" }).eq("id", open.id);
      const { data: old } = await db.from("questionnaire_versions").select("version").eq("id", open.version_id).maybeSingle();
      note = ` Já existia um envio da versão ${old?.version ?? "anterior"}; este é um novo envio da versão ${currentVersion ?? "atual"}, e o link anterior deixou de valer.`;
    }
    a = await create();
    if (!a) return { ok: false, message: "Não foi possível criar o envio." };
    if (open) await db.from("questionnaire_assignments").update({ superseded_by: a.id }).eq("id", open.id);
  }
  const link = `${deps.siteUrl.replace(/\/$/, "")}/q/${a.token}`;
  const first = String(contact.name ?? "").trim().split(/\s+/)[0] || "tudo bem";
  const markSent = async () => { await db.from("questionnaire_assignments").update({ status: "enviado", sent_at: new Date().toISOString(), sent_channel: via }).eq("id", a!.id as string); };

  if (via === "link") {
    // Só registra que o link foi copiado (histórico); o estado NÃO vira "Enviado".
    await db.from("questionnaire_assignments").update({ link_copied_at: new Date().toISOString() }).eq("id", a.id as string);
    return { ok: true, link, assignmentId: String(a.id), message: `Link individual pronto: copie e envie a este contato. O estado continua Pendente até o envio ou a resposta.${note}` };
  }
  if (via === "whatsapp") {
    const sent = await deps.sendWhatsapp(contactId, `Olá, ${first}! Para o seu atendimento na ${deps.clientName}, preencha este formulário: ${link}`);
    if (!sent.ok) return { ok: false, link, message: `Não foi possível enviar pelo WhatsApp${sent.error ? `: ${sent.error}` : "."} O link individual foi criado, é só copiar.` };
    await markSent();
    return { ok: true, link, assignmentId: String(a.id), message: `Link enviado pelo WhatsApp.${note}` };
  }
  const subject = `${deps.clientName}: formulário para preencher`;
  const html = `<p>Olá, ${esc(first)}!</p><p>Para o seu atendimento na ${esc(deps.clientName)}, preencha este formulário:</p><p><a href="${esc(link)}">Abrir o formulário</a></p><p style="color:#666;font-size:12px">O link é só seu e vale para uma única resposta.</p>`;
  const text = `Olá, ${first}!\n\nPara o seu atendimento na ${deps.clientName}, preencha este formulário:\n${link}\n\nO link é só seu e vale para uma única resposta.`;
  const sent = await deps.sendEmail(String(contact.email), (contact.name as string | null) ?? null, subject, html, text);
  if (!sent.ok) return { ok: false, link, message: `Não foi possível enviar o e-mail${sent.error ? `: ${sent.error}` : "."} O link individual foi criado, é só copiar.` };
  await markSent();
  const origem = sent.from ? (sent.from.own ? `de ${sent.from.address}` : `pelo remetente padrão da Naya${sent.from.address ? ` (${sent.from.address})` : ""}, que não é o domínio da empresa`) : "";
  return { ok: true, link, assignmentId: String(a.id), message: `Link enviado por e-mail${origem ? ` ${origem}` : ""}.${note}` };
}
