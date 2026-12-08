"use server";

import { revalidatePath } from "next/cache";
import { userIdByEmail } from "@/lib/auth-lookup";
import { redirect } from "next/navigation";
import { chat } from "@/lib/ai";
import type { GrantInput } from "@/lib/onboarding-auth";
import * as svc from "@/lib/onboarding-service";
import type { DecisionInput } from "@/lib/onboarding-sessions-data";
import { aiRuntime } from "@/lib/reply-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

// Onboarding Inteligente (F1): casca fina das ações. Toda regra (quem pode, o que bloqueia, o que muda no Cérebro) está em src/lib/onboarding-service.ts e na camada de dados, que
// conferem no banco a cada chamada. Aqui só se resolve quem está logado e qual é a empresa (pela sessão do usuário, então a RLS já limita ao que ele alcança).
// Nenhum menu ou link leva a esta tela ainda: ela só passa a existir para o usuário depois da migration 20261214000015 e da autorização expressa do dono do produto.

type Failure = { ok: false; error: string };
async function ctxFor(slug: string): Promise<svc.Ctx | Failure> {
  const user = await createClient();
  const { data: auth } = await user.auth.getUser();
  if (!auth.user) return { ok: false, error: "Entre na sua conta para continuar." };
  const { data: client } = await user.from("clients").select("id, slug, name, segment").eq("slug", String(slug ?? "").slice(0, 80)).maybeSingle();
  if (!client) return { ok: false, error: "Empresa não encontrada ou sem acesso." };
  return { admin: createAdminClient(), user: user as never, userId: auth.user.id, client };
}
const refresh = (slug: string) => revalidatePath(`/c/${slug}/onboarding`);
async function run<T extends { ok: boolean }>(slug: string, f: (ctx: svc.Ctx) => Promise<T>): Promise<T | Failure> {
  const ctx = await ctxFor(slug);
  if ("ok" in ctx) return ctx;
  const r = await f(ctx);
  if (r.ok) refresh(slug);
  return r;
}

export async function onboardingView(slug: string, page?: string): Promise<svc.View | Failure> {
  const ctx = await ctxFor(slug);
  return "ok" in ctx ? ctx : svc.getView(ctx, { page: page ? String(page).slice(0, 40) : undefined });
}
// Lembrete para o dono (painel e Cérebro). Nunca falha: sem login, sem empresa ou sem direito, devolve null.
export async function onboardingNoticeFor(slug: string): Promise<svc.NoticeState | null> {
  const ctx = await ctxFor(slug);
  return "ok" in ctx ? null : svc.notice(ctx);
}
export async function startOnboarding(slug: string) { return run(slug, svc.start); }
export async function acknowledgeOnboardingNotice(slug: string) { return run(slug, svc.acknowledge); }
export async function answerOnboarding(slug: string, input: svc.AnswerInput) { return run(slug, (ctx) => svc.answer(ctx, input)); }
export async function saveOnboardingBlock(slug: string, input: Parameters<typeof svc.saveBlock>[1]) { return run(slug, (ctx) => svc.saveBlock(ctx, input)); }
export async function decideOnboardingBulk(slug: string, input: Parameters<typeof svc.decideBulk>[1]) { return run(slug, (ctx) => svc.decideBulk(ctx, input)); }
export async function grantOnboardingAuthorization(slug: string, input: GrantInput) { return run(slug, (ctx) => svc.grant(ctx, input)); }
export async function revokeOnboardingAuthorization(slug: string, grantId: string) { return run(slug, (ctx) => svc.revoke(ctx, String(grantId ?? "").slice(0, 80))); }
export async function decideOnboardingItem(slug: string, itemId: string, input: DecisionInput) { return run(slug, (ctx) => svc.decide(ctx, String(itemId ?? "").slice(0, 20), input)); }
export async function applyOnboarding(slug: string) { return run(slug, svc.applyAll); }
export async function generateOnboardingProposal(slug: string) {
  return run(slug, (ctx) => svc.generate(ctx, { chat: (i) => chat(i as never), runtime: async (id) => { const r = await aiRuntime(id); return { chain: r.chain, underBudget: r.underBudget }; } }));
}

// Autorizar pelo e-mail: gerente é achado entre os usuários da empresa (no serviço); a equipe Naya é achada aqui, e só vale se a pessoa é de fato da equipe.
export async function grantOnboardingByEmail(slug: string, input: { email: string; kind: "gerente" | "equipe_naya"; scopes: string[]; days?: number }) {
  return run(slug, (ctx) => svc.grantByEmail(ctx, input, {
    staffUserIdByEmail: async (email) => {
      const id = await userIdByEmail(ctx.admin, email); // F65: busca direta, sem o limite de 1.000 usuários
      if (!id) return null;
      const { data: staff } = await ctx.admin.from("naya_staff").select("user_id").eq("user_id", id).maybeSingle();
      return staff ? id : null;
    },
  }));
}

// ---------- formulários da tela: leem o FormData, chamam as ações acima e voltam para a tela com um aviso ----------
const field = (f: FormData, k: string, max = 3000) => String(f.get(k) ?? "").slice(0, max);
const back = (slug: string, message: string, page?: string, extra = ""): never => redirect(`/c/${encodeURIComponent(slug)}/onboarding?${page ? `pagina=${encodeURIComponent(page)}&` : ""}aviso=${encodeURIComponent(message)}${extra}`);
const alertsText = (alerts: { note: string }[]) => (alerts.length ? ` Atenção: ${alerts.map((a) => a.note).join(" ")}` : "");

export async function formStart(form: FormData) { const slug = field(form, "slug", 80); const r = await startOnboarding(slug); back(slug, r.ok ? "Onboarding iniciado." : r.error); }
export async function formAcknowledge(form: FormData) { const slug = field(form, "slug", 80); const r = await acknowledgeOnboardingNotice(slug); back(slug, r.ok ? "Aviso lido. Pode começar." : r.error); }
export async function formAnswer(form: FormData) {
  const slug = field(form, "slug", 80), kind = field(form, "kind", 20), id = field(form, "id", 20);
  const input: svc.AnswerInput | null = kind === "triage" ? { kind, id, value: field(form, "value", 40) } : kind === "question" ? { kind, id, text: field(form, "text") } : kind === "na" || kind === "skip" ? { kind, id }
    : kind === "faq" ? { kind, question: field(form, "question", 300), answer: field(form, "answer") } : null;
  if (!input) return back(slug, "Pedido inválido.");
  const r = await answerOnboarding(slug, input);
  back(slug, r.ok ? `${input.kind === "skip" ? "Pergunta adiada." : "Salvo."}${alertsText(r.alerts)}` : r.error);
}
export async function formGenerate(form: FormData) {
  const slug = field(form, "slug", 80); const r = await generateOnboardingProposal(slug);
  back(slug, r.ok ? `Proposta gerada ${r.level === "ia" ? "com a IA da sua empresa" : "com as respostas como você escreveu"}: ${r.items} ${plural(r.items, "item", "itens")}. Revise abaixo.` : r.error);
}
export async function formDecide(form: FormData) {
  const slug = field(form, "slug", 80);
  const action = field(form, "action", 10) === "recusar" ? "recusar" : "aprovar";
  const resolution = field(form, "resolution", 12);
  const r = await decideOnboardingItem(slug, field(form, "item", 20), {
    action, text: field(form, "text") || undefined, resolution: resolution === "manter" || resolution === "substituir" ? resolution : undefined,
    ackAlerts: form.get("ack_alerts") === "1", confirm: form.get("confirm") === "1", ackCatalog: form.get("ack_catalog") === "1",
  });
  back(slug, r.ok ? (action === "aprovar" ? "Item aprovado." : "Item recusado.") : r.error);
}
// Salva o bloco de perguntas da página (Pacote A). Campos: `triage_<id>`, `text_<id>` com `base_<id>` (resumo do texto que a página abriu, para não sobrescrever o que mudou), `na_<id>`.
export async function formSaveBlock(form: FormData) {
  const slug = field(form, "slug", 80), page = field(form, "page", 40);
  const triage: Record<string, string> = {}, answers: Record<string, { text: string; base?: string }> = {}, na: string[] = [];
  for (const [k, v] of form.entries()) {
    const val = String(v);
    if (k.startsWith("triage_")) triage[k.slice(7, 27)] = val.slice(0, 40);
    else if (k.startsWith("text_")) answers[k.slice(5, 25)] = { text: val.slice(0, 3000), base: String(form.get(`base_${k.slice(5, 25)}`) ?? "").slice(0, 20) };
    else if (k.startsWith("na_") && val === "1") na.push(k.slice(3, 23));
  }
  const go = field(form, "go", 12) === "continuar" ? "continuar" : "salvar";
  const r = await saveOnboardingBlock(slug, { page, go, discardProposal: form.get("discard_proposal") === "1", triage, answers, na });
  if (!r.ok) return back(slug, r.error, page, "&rascunho=1"); // o navegador devolve o texto digitado aos campos
  const parts: string[] = [];
  parts.push(r.saved ? `${r.saved} ${plural(r.saved, "resposta salva", "respostas salvas")}.` : "Nada mudou.");
  if (r.discardedProposal) parts.push("A proposta anterior foi descartada: gere de novo quando terminar.");
  if (r.conflicts.length) parts.push(`Não sobrescrevi, porque mudaram desde que você abriu a página: ${r.conflicts.map((c) => c.label).join("; ")}. O campo mostra a versão atual; a sua está logo abaixo dele, com um botão para usá-la.`);
  if (r.tooShort.length) parts.push(`Muito ${plural(r.tooShort.length, "curta", "curtas")}, escreva um pouco mais: ${r.tooShort.map((c) => c.label).join("; ")}.`);
  if (r.alerts.length) parts.push(`Atenção: ${r.alerts.flatMap((a) => a.notes).join(" ")}`);
  if (go === "continuar" && r.missing.length) parts.push(`Para continuar, responda: ${r.missing.map((m) => m.label).join("; ")}.`);
  const lost = r.conflicts.length > 0 || r.tooShort.length > 0; // o que não foi salvo volta à tela: ao campo, ou ao lado da versão atual se houve conflito
  back(slug, parts.join(" "), lost ? page : r.next, lost ? `&rascunho=1${r.conflicts.length ? `&conflitos=${r.conflicts.map((c) => c.id).join(",")}` : ""}` : "");
}
// Revisão em lote: "aprovar" e "recusar" valem para os marcados (`ids`); "aprovar_livres" aprova todos os que não exigem decisão individual.
export async function formDecideBulk(form: FormData) {
  const slug = field(form, "slug", 80), act = field(form, "action", 20);
  const action = act === "recusar" ? "recusar" : "aprovar";
  const r = await decideOnboardingBulk(slug, { action, ids: form.getAll("ids").map((v) => String(v).slice(0, 20)).slice(0, 200), allEligible: act === "aprovar_livres" });
  back(slug, r.ok ? `${r.done} ${plural(r.done, "item", "itens")} ${action === "aprovar" ? plural(r.done, "aprovado", "aprovados") : plural(r.done, "recusado", "recusados")}.${r.skipped ? ` ${r.skipped} ${plural(r.skipped, "ficou", "ficaram")} de fora: ${plural(r.skipped, "exige", "exigem")} a sua decisão individual.` : ""}` : r.error);
}
export async function formApply(form: FormData) {
  const slug = field(form, "slug", 80); const r = await applyOnboarding(slug);
  back(slug, r.ok ? "Pronto: o que você aprovou foi aplicado ao Cérebro da Naya." : r.error);
}
export async function formGrant(form: FormData) {
  const slug = field(form, "slug", 80);
  const kind = field(form, "kind", 12) === "equipe_naya" ? "equipe_naya" : "gerente";
  const r = await grantOnboardingByEmail(slug, { email: field(form, "email", 200), kind, scopes: form.getAll("scopes").map(String).slice(0, 6), days: Number(field(form, "days", 3)) || undefined });
  back(slug, r.ok ? "Autorização registrada." : r.error);
}
export async function formRevoke(form: FormData) {
  const slug = field(form, "slug", 80); const r = await revokeOnboardingAuthorization(slug, field(form, "grant", 80));
  back(slug, r.ok ? "Autorização revogada." : r.error);
}
