import "server-only";
import {
  EMAIL_EXAMPLE_VARS, EMAIL_LIMITS, dailyCapReached, emailIneligibleReason, isValidEmail, marketingVarsProblem, renderEmailText, unknownEmailVariables,
} from "@/lib/email-marketing-rules";
import { emailServiceProblem, loadClient, senderPolicy, senderProblem, sendMarketingMail, type AdminDb } from "@/lib/email-marketing";
import { dayStart } from "@/lib/period";
import { createAdminClient } from "@/lib/supabase/admin";
import { contactVars } from "@/lib/templates";

// Envio individual de E-mail Marketing: UM contato, sem máquina nem campanha. Reaproveita o envio (sendMarketingMail:
// remetente da empresa, rodapé, descadastro, Resend e modo teste), a elegibilidade (emailIneligibleReason) e os limites
// do E-mail Marketing (menos o intervalo de 3 dias, que é só das máquinas). O destinatário vem SEMPRE do banco (nunca da tela). O registro fica em email_individual_sends.

export type IndividualInput = {
  clientId: string; contactId: string; templateId: string | null; subject: string; body: string;
  requestId: string; user: { id: string | null; name: string };
};
export type IndividualResult = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_EMAIL = "Este contato não possui um endereço de e-mail cadastrado.";
const OPTED_OUT = "Este contato optou por não receber E-mail Marketing. O envio está bloqueado.";

// Mensagem da tela para o motivo de inelegibilidade (a regra em si é a de sempre, em emailIneligibleReason).
export function individualBlockMessage(reason: string): string {
  if (reason === "Contato sem e-mail.") return NO_EMAIL;
  if (/descadastrado|pediu para não receber/.test(reason)) return OPTED_OUT;
  return reason;
}

export function validateIndividualText(subjectRaw: string, bodyRaw: string): { ok: true; subject: string; body: string } | { ok: false; error: string } {
  const subject = subjectRaw.trim(), body = bodyRaw.trim();
  if (!subject) return { ok: false, error: "Escreva o assunto do e-mail." };
  if (subject.length > EMAIL_LIMITS.maxSubject) return { ok: false, error: `O assunto pode ter até ${EMAIL_LIMITS.maxSubject} caracteres.` };
  if (/[\r\n]/.test(subject)) return { ok: false, error: "O assunto deve ter uma linha só." };
  if (!body) return { ok: false, error: "Escreva o conteúdo do e-mail." };
  if (body.length > EMAIL_LIMITS.maxBody) return { ok: false, error: `O conteúdo pode ter até ${EMAIL_LIMITS.maxBody} caracteres.` };
  const unknown = [...unknownEmailVariables(`${subject}\n${body}`), ...marketingVarsProblem(`${subject}\n${body}`)];
  if (unknown.length) return { ok: false, error: `${[...new Set(unknown)].map((k) => `{${k}}`).join(", ")} não está disponível neste envio.` };
  return { ok: true, subject, body };
}

export async function sendIndividualEmail(input: IndividualInput, now = new Date(), db: AdminDb = createAdminClient()): Promise<IndividualResult> {
  if (!UUID.test(input.requestId) || !UUID.test(input.contactId)) return { ok: false, error: "Pedido de envio inválido. Abra a tela de novo." };
  const service = emailServiceProblem();
  if (service) return { ok: false, error: service };
  const text = validateIndividualText(input.subject, input.body);
  if (!text.ok) return text;

  // Contato e e-mail determinados aqui, dentro da empresa; nada disso vem do navegador.
  const { data: contact } = await db.from("contacts").select("id, name, email, opted_out_at, email_opted_out_at, merged_into")
    .eq("id", input.contactId).eq("client_id", input.clientId).maybeSingle();
  if (!contact || contact.merged_into) return { ok: false, error: "Contato não encontrado." };
  const ineligible = emailIneligibleReason(contact);
  if (ineligible) return { ok: false, error: individualBlockMessage(ineligible) };

  let template: { id: string; button_label: string | null; button_url: string | null } | null = null;
  if (input.templateId) {
    const { data: t } = await db.from("email_templates").select("id, button_label, button_url, active, archived_at")
      .eq("id", input.templateId).eq("client_id", input.clientId).maybeSingle();
    if (!t || !t.active || t.archived_at) return { ok: false, error: "O template escolhido não está disponível. Escolha outro." };
    template = t;
  }

  const client = await loadClient(db, input.clientId, now);
  const problem = senderProblem(client.sender, senderPolicy(), client.slug);
  if (problem) return { ok: false, error: problem };

  // Só o teto diário de segurança da empresa (somando máquinas e envios individuais). NÃO vale o intervalo de 3 dias entre e-mails
  // de marketing: é uma ação manual, e quem a faz pode precisar escrever ao contato logo depois de uma máquina.
  const dayFrom = dayStart(now, 0, client.timezone).toISOString();
  const { count: individualToday } = await db.from("email_individual_sends").select("id", { count: "exact", head: true })
    .eq("client_id", input.clientId).eq("kind", "individual").eq("status", "enviado").gte("sent_at", dayFrom);
  if (dailyCapReached(client.sentToday + (individualToday ?? 0))) return { ok: false, error: "O limite diário de e-mails de marketing da empresa foi atingido. Tente amanhã." };

  // Resolve as variáveis do contato certo antes de gravar qualquer coisa.
  const vars = (await contactVars(input.clientId, [contact.id])).get(contact.id) ?? {};

  // Registro primeiro: o request_id único barra o clique duplo (a segunda tentativa não chega ao Resend).
  const { data: row, error: insertError } = await db.from("email_individual_sends").insert({
    client_id: input.clientId, kind: "individual", contact_id: contact.id, request_id: input.requestId, to_email: contact.email, template_id: template?.id ?? null,
    subject: renderEmailText(text.subject, vars), status: "enviando", sent_by_user: input.user.id, sent_by_name: input.user.name,
  }).select("id").single();
  if (insertError || !row) {
    return { ok: false, error: insertError?.code === "23505" ? "Este e-mail já foi enviado (ou está sendo enviado). Não foi enviado de novo." : "Não foi possível registrar o envio." };
  }

  const r = await sendMarketingMail(client, { id: contact.id, email: contact.email! }, { subject: text.subject, body: text.body, button_label: template?.button_label ?? null, button_url: template?.button_url ?? null }, vars, `naya-ind-${row.id}`);
  if (!r.ok) {
    const error = "unfilled" in r ? "O texto usa uma informação que não existe para este contato." : r.error.slice(0, 300);
    await db.from("email_individual_sends").update({ status: "falhou", error }).eq("id", row.id);
    return { ok: false, error: `Não foi possível enviar: ${error}` };
  }
  await db.from("email_individual_sends").update({ status: "enviado", sent_at: new Date().toISOString(), provider_id: r.id }).eq("id", row.id);
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Enviar teste: o template (ou o texto em edição) para um endereço DIGITADO, para ver o e-mail real antes de usar. Mesmo envio,
// remetente e rodapé; o link de descadastro não aponta para ninguém. O contato de referência só empresta os dados das variáveis:
// não é destinatário, não vai para o registro e não entra no histórico nem na frequência de marketing de ninguém.
// ---------------------------------------------------------------------------------------------------------------
export type TestInput = {
  clientId: string; to: string; referenceContactId: string | null; templateId: string | null; subject: string; body: string;
  buttonLabel: string; buttonUrl: string; requestId: string; user: { id: string | null; name: string };
};

export async function sendTestEmail(input: TestInput, now = new Date(), db: AdminDb = createAdminClient()): Promise<IndividualResult> {
  if (!UUID.test(input.requestId) || (input.referenceContactId && !UUID.test(input.referenceContactId))) return { ok: false, error: "Pedido de envio inválido. Abra a tela de novo." };
  const to = input.to.trim();
  if (!isValidEmail(to)) return { ok: false, error: "Digite um e-mail válido para receber o teste." };
  const service = emailServiceProblem();
  if (service) return { ok: false, error: service };
  const text = validateIndividualText(input.subject, input.body);
  if (!text.ok) return text;
  const label = input.buttonLabel.trim(), url = input.buttonUrl.trim();
  if (!!label !== !!url) return { ok: false, error: "O botão precisa de texto e endereço, ou de nenhum dos dois." };
  if (label.length > EMAIL_LIMITS.maxButtonLabel || (url && !/^https:\/\/[^\s]+$/i.test(url))) return { ok: false, error: "O botão é inválido: o endereço deve começar com https://" };

  if (input.templateId) {
    const { data: t } = await db.from("email_templates").select("id").eq("id", input.templateId).eq("client_id", input.clientId).maybeSingle();
    if (!t) return { ok: false, error: "Template não encontrado." };
  }
  const client = await loadClient(db, input.clientId, now);
  const problem = senderProblem(client.sender, senderPolicy(), client.slug);
  if (problem) return { ok: false, error: problem };

  const dayFrom = dayStart(now, 0, client.timezone).toISOString();
  const { count: testsToday } = await db.from("email_individual_sends").select("id", { count: "exact", head: true })
    .eq("client_id", input.clientId).eq("kind", "teste").gte("created_at", dayFrom);
  if ((testsToday ?? 0) >= EMAIL_LIMITS.testsPerDay) return { ok: false, error: `O limite de ${EMAIL_LIMITS.testsPerDay} e-mails de teste por dia foi atingido.` };

  let vars: Record<string, string> = { ...EMAIL_EXAMPLE_VARS, empresa: client.name || EMAIL_EXAMPLE_VARS.empresa };
  if (input.referenceContactId) {
    const found = (await contactVars(input.clientId, [input.referenceContactId])).get(input.referenceContactId);
    if (!found) return { ok: false, error: "Contato de referência não encontrado." };
    vars = found;
  }

  const { data: row, error: insertError } = await db.from("email_individual_sends").insert({
    client_id: input.clientId, kind: "teste", contact_id: null, request_id: input.requestId, to_email: to, template_id: input.templateId,
    subject: renderEmailText(text.subject, vars), status: "enviando", sent_by_user: input.user.id, sent_by_name: input.user.name,
  }).select("id").single();
  if (insertError || !row) {
    return { ok: false, error: insertError?.code === "23505" ? "Este teste já foi enviado (ou está sendo enviado). Não foi enviado de novo." : "Não foi possível registrar o envio." };
  }
  const r = await sendMarketingMail(client, { id: null, email: to }, { subject: text.subject, body: text.body, button_label: label || null, button_url: url || null }, vars, `naya-teste-${row.id}`, { test: true });
  if (!r.ok) {
    const error = "unfilled" in r ? "O texto usa uma informação que não existe para o contato de referência." : r.error.slice(0, 300);
    await db.from("email_individual_sends").update({ status: "falhou", error }).eq("id", row.id);
    return { ok: false, error: `Não foi possível enviar o teste: ${error}` };
  }
  await db.from("email_individual_sends").update({ status: "enviado", sent_at: new Date().toISOString(), provider_id: r.id }).eq("id", row.id);
  return { ok: true };
}
