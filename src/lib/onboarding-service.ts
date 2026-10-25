import "server-only";
import { ACADEMIA, type Template } from "@/lib/brain-templates";
import {
  addFaq, type Alert, type Existing, markNotApplicable, nextStep, parseState, type Proposal, progress, type ProposalItem, setAnswer, setTriage, skip, type Step,
} from "@/lib/onboarding-engine";
import { generateProposal, type Deps } from "@/lib/onboarding-proposal-ai";
import { type Offering, parseReview, summarize, type Verdict } from "@/lib/onboarding-review";
import { type Grant, type GrantInput, parseGrants } from "@/lib/onboarding-auth";
import {
  acknowledgePrivacyNotice, actorOf, applyReviewed, type ApplyOutcome, type DecisionInput, ensureSession, grantAuthorization, isNayaStaff, loadOpenSession, memberRole, revokeAuthorization,
  saveDecision, saveInterviewState, type Session, sessionsAvailable, storeProposal,
} from "@/lib/onboarding-sessions-data";
import type { createAdminClient } from "@/lib/supabase/admin";

// Onboarding Inteligente (F1), fatia 6: o serviço que liga a biblioteca (motor, revisão, autorização, aplicação) ao app. As server actions são uma casca fina por cima: aqui ficam a
// resolução do modelo, a leitura do que já está no Cérebro, o modelo de leitura para a tela e cada operação. Toda regra de "quem pode" é conferida no banco pela camada de dados.
// Nada aqui é ligado a menu ou link: sem a migration 20261214000015 aplicada, `getView` responde "indisponível" em vez de errar.

type Db = ReturnType<typeof createAdminClient>;
export type Ctx = { admin: Db; user: Db; userId: string; client: { id: string; slug: string; name: string; segment: string }; now?: Date };
export type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });
const UNAVAILABLE = "O onboarding ainda não está disponível.";

// Versão do aviso de privacidade que a tela mostra. É um RASCUNHO (docs/DESENHO_ONBOARDING_INTELIGENTE.md, 11.10): vira a versão definitiva quando o aviso for preenchido com informações confirmadas (O5).
export const PRIVACY_NOTICE_VERSION = "2026-10-rascunho";

export const templateFor = (segment: string): Template | null => (segment === "academia" ? ACADEMIA : null);

// O que já está no Cérebro (aprovado): serve para não repetir pergunta e para dizer o que muda.
async function loadExisting(ctx: Ctx): Promise<Existing> {
  const { data } = await ctx.user.from("brain_items").select("key, layer, question, answer, approved").eq("client_id", ctx.client.id).eq("approved", true);
  const out: Existing = { answers: {}, faqs: [] };
  for (const r of (data ?? []) as { key: string | null; layer: string; question: string | null; answer: string }[]) {
    if (r.layer === "faq") out.faqs.push({ question: r.question ?? "", answer: r.answer });
    else if (r.key) out.answers[r.key] = r.answer;
  }
  return out;
}
async function loadOfferings(ctx: Ctx): Promise<Offering[]> {
  const { data } = await ctx.admin.from("offerings").select("name, price, promo_price").eq("client_id", ctx.client.id).eq("active", true);
  return (data ?? []) as Offering[];
}

async function open(ctx: Ctx): Promise<{ ok: true; template: Template; session: Session } | Fail> {
  const template = templateFor(ctx.client.segment);
  if (!template) return fail("Ainda não há onboarding para este tipo de empresa.");
  if (!(await sessionsAvailable(ctx.admin))) return fail(UNAVAILABLE);
  const session = await loadOpenSession(ctx.admin, ctx.client.id, template.key);
  if (!session) return fail("Inicie o onboarding primeiro.");
  return { ok: true, template, session };
}

// Quem é cada pessoa autorizada, para o dono reconhecer: nome ou e-mail do gerente; "Equipe Naya" para a equipe (sem expor o e-mail de ninguém da equipe).
async function labelGrants(ctx: Ctx, grants: Grant[]): Promise<(Grant & { label: string })[]> {
  const ids = [...new Set(grants.filter((g) => g.grantee_kind === "gerente").map((g) => g.grantee_user_id))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data } = await ctx.admin.from("members").select("user_id, name, email").eq("client_id", ctx.client.id).in("user_id", ids);
    for (const m of (data ?? []) as { user_id: string; name: string | null; email: string | null }[]) names.set(m.user_id, m.name || m.email || "Gerente");
  }
  return grants.map((g) => ({ ...g, label: g.grantee_kind === "equipe_naya" ? "Equipe Naya" : names.get(g.grantee_user_id) ?? "Gerente" })).reverse();
}

// ---------- leitura para a tela ----------
export type ItemView = ProposalItem & { verdict: Pick<Verdict, "state" | "reasons" | "final" | "conflict"> };
export type SessionView = {
  id: string; status: string;
  privacy: { current: string; version: string | null; ackAt: string | null; needsAck: boolean };
  role: { isOwner: boolean; canFill: boolean; canConfirm: boolean; canApply: boolean };
  step: Step | null; progress: ReturnType<typeof progress>; answeredCount: number;
  proposal: null | { level: Proposal["level"]; notes: string[]; discarded: Proposal["discarded"]; gaps: string[]; items: ItemView[]; summary: { decided: number; total: number; allDecided: boolean; blocked: number; canApply: boolean } };
  grants: (Grant & { label: string })[] | null; // só o dono vê quem foi autorizado
  applied: unknown | null;
};
export type View =
  | { available: false; reason: string }
  | { available: true; template: { key: string; name: string }; session: null; canStart: boolean; lastApplied: { at: string; by_kind: string } | null }
  | { available: true; template: { key: string; name: string }; session: SessionView; canStart: false };

export async function getView(ctx: Ctx): Promise<View> {
  const template = templateFor(ctx.client.segment);
  if (!template) return { available: false, reason: "Ainda não há onboarding para este tipo de empresa." };
  if (!(await sessionsAvailable(ctx.admin))) return { available: false, reason: UNAVAILABLE };
  const meta = { key: template.key, name: template.name };
  const now = ctx.now ?? new Date();
  const role = await memberRole(ctx.admin, ctx.client.id, ctx.userId);
  // Esta leitura usa a conexão do servidor (ignora a RLS), então repete a regra de leitura da tabela: dono, quem tem a permissão do Cérebro, ou a equipe Naya.
  if (!role?.hasCerebro && !(await isNayaStaff(ctx.admin, ctx.userId))) return { available: false, reason: "Você não tem acesso ao Cérebro da IA desta empresa." };
  const session = await loadOpenSession(ctx.admin, ctx.client.id, template.key);
  if (!session) {
    const { data: last } = await ctx.admin.from("onboarding_sessions").select("applied, applied_at").eq("client_id", ctx.client.id).eq("template_key", template.key).eq("status", "aplicado").order("applied_at", { ascending: false }).limit(1).maybeSingle();
    const l = last as { applied: { applied_by_kind?: string } | null; applied_at: string | null } | null;
    return { available: true, template: meta, session: null, canStart: !!role?.isOwner, lastApplied: l?.applied_at ? { at: l.applied_at, by_kind: l.applied?.applied_by_kind ?? "empresa" } : null };
  }

  const [fill, confirm, apply] = await Promise.all(["preencher", "confirmar_reforcados", "aplicar"].map((s) => actorOf(ctx.admin, session, ctx.userId, s as never, now)));
  const isOwner = !!role?.isOwner;
  const existing = await loadExisting(ctx);
  const state = parseState(session.answers);
  const needsAck = !session.privacy_notice_ack_at || session.privacy_notice_version !== PRIVACY_NOTICE_VERSION;
  let proposal: SessionView["proposal"] = null;
  const raw = session.proposal as (Proposal & { review?: unknown }) | null | undefined;
  if (raw && Array.isArray(raw.items)) {
    const sum = summarize(raw.items, parseReview(raw.review), await loadOfferings(ctx));
    proposal = {
      level: raw.level, notes: raw.notes ?? [], discarded: raw.discarded ?? [], gaps: raw.gaps ?? [],
      items: sum.verdicts.map((v) => ({ ...v.item, verdict: { state: v.state, reasons: v.reasons, ...(v.final ? { final: v.final } : {}), ...(v.conflict ? { conflict: v.conflict } : {}) } })),
      summary: { decided: sum.decided, total: sum.total, allDecided: sum.allDecided, blocked: sum.blocked.length, canApply: sum.canApply },
    };
  }
  return {
    available: true, template: meta, canStart: false,
    session: {
      id: session.id, status: session.status,
      privacy: { current: PRIVACY_NOTICE_VERSION, version: session.privacy_notice_version, ackAt: session.privacy_notice_ack_at, needsAck },
      role: { isOwner, canFill: !!fill, canConfirm: !!confirm, canApply: !!apply },
      step: nextStep(template, state, existing), progress: progress(template, state, existing),
      answeredCount: Object.keys(state.answers).length + Object.keys(state.triage).length + state.faq.length,
      proposal, grants: isOwner ? await labelGrants(ctx, parseGrants(session.authorizations)) : null, applied: session.applied ?? null,
    },
  };
}

// ---------- operações ----------
// Só o DONO inicia (a autorização de gerente e equipe fica dentro da sessão, e quem concede é o dono).
export async function start(ctx: Ctx): Promise<{ ok: true } | Fail> {
  const template = templateFor(ctx.client.segment);
  if (!template) return fail("Ainda não há onboarding para este tipo de empresa.");
  if (!(await sessionsAvailable(ctx.admin))) return fail(UNAVAILABLE);
  const role = await memberRole(ctx.admin, ctx.client.id, ctx.userId);
  if (!role?.isOwner) return fail("Só o dono da empresa inicia o onboarding.");
  const s = await ensureSession(ctx.admin, ctx.client.id, template.key, ctx.userId);
  return s ? { ok: true } : fail(UNAVAILABLE);
}

export async function acknowledge(ctx: Ctx): Promise<{ ok: true } | Fail> {
  const o = await open(ctx);
  if (!o.ok) return o;
  const r = await acknowledgePrivacyNotice(ctx.admin, o.session, ctx.userId, PRIVACY_NOTICE_VERSION, ctx.now);
  return r.ok ? { ok: true } : fail(r.error);
}

export type AnswerInput =
  | { kind: "triage"; id: string; value: string }
  | { kind: "question"; id: string; text: string }
  | { kind: "na"; id: string }
  | { kind: "skip"; id: string }
  | { kind: "faq"; question: string; answer: string };

export async function answer(ctx: Ctx, input: AnswerInput): Promise<{ ok: true; alerts: Alert[]; step: Step | null } | Fail> {
  const o = await open(ctx);
  if (!o.ok) return o;
  const now = ctx.now ?? new Date();
  const actor = await actorOf(ctx.admin, o.session, ctx.userId, "preencher", now);
  if (!actor) return fail("Você não tem autorização para preencher este onboarding.");
  const who = { by: ctx.userId, by_kind: actor.by_kind, ...(actor.grant_id ? { grant_id: actor.grant_id } : {}) };
  const state = parseState(o.session.answers);
  let next = state; let alerts: Alert[] = [];
  if (input.kind === "triage") { const r = setTriage(o.template, state, input.id, input.value, who, now); if (!r.ok) return fail(r.error); next = r.state; }
  else if (input.kind === "question") { const r = setAnswer(o.template, state, input.id, input.text, who, now); if (!r.ok) return fail(r.error); next = r.state; alerts = r.value; }
  else if (input.kind === "na") { const r = markNotApplicable(o.template, state, input.id, who, now); if (!r.ok) return fail(r.error); next = r.state; }
  else if (input.kind === "skip") next = skip(o.template, state, input.id);
  else if (input.kind === "faq") { const r = addFaq(state, input.question, input.answer, who, now); if (!r.ok) return fail(r.error); next = r.state; alerts = r.value; }
  else return fail("Pedido inválido.");
  const saved = await saveInterviewState(ctx.admin, o.session, ctx.userId, next, now);
  if (!saved.ok) return fail(saved.error);
  return { ok: true, alerts, step: nextStep(o.template, next, await loadExisting(ctx)) };
}

export async function grant(ctx: Ctx, input: GrantInput): Promise<{ ok: true; grant: Grant } | Fail> {
  const o = await open(ctx);
  if (!o.ok) return o;
  const r = await grantAuthorization(ctx.admin, o.session, ctx.userId, input, ctx.now);
  return r.ok ? { ok: true, grant: r.value } : fail(r.error);
}
// O dono escolhe a pessoa pelo e-mail (a equipe Naya não tem nome na tabela e a lista de quem é da equipe não é exposta). Gerente: precisa estar entre os usuários da empresa.
// Equipe Naya: a resolução do e-mail é injetada e só devolve alguém que de fato é da equipe; a recusa é a mesma para "não existe" e "não é da equipe" (sem sondar quem é equipe).
export async function grantByEmail(ctx: Ctx, input: { email: string; kind: "gerente" | "equipe_naya"; scopes: string[]; days?: number }, deps: { staffUserIdByEmail: (email: string) => Promise<string | null> }): Promise<{ ok: true; grant: Grant } | Fail> {
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("Digite um e-mail válido.");
  const days = input.days === undefined ? undefined : Number(input.days);
  if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 30)) return fail("A validade deve ser de 1 a 30 dias.");
  let userId: string | null = null;
  if (input.kind === "gerente") {
    const { data } = await ctx.admin.from("members").select("user_id").eq("client_id", ctx.client.id).eq("email", email).maybeSingle();
    userId = (data as { user_id: string } | null)?.user_id ?? null;
    if (!userId) return fail("Não encontramos essa pessoa entre os usuários da empresa.");
  } else if (input.kind === "equipe_naya") {
    userId = await deps.staffUserIdByEmail(email);
    if (!userId) return fail("Não encontramos essa pessoa na equipe Naya.");
  } else return fail("Tipo de pessoa inválido.");
  const now = ctx.now ?? new Date();
  const r = await grant(ctx, { granteeUserId: userId, granteeKind: input.kind, scopes: input.scopes, ...(days ? { expiresAt: new Date(now.getTime() + days * 86400000).toISOString() } : {}) });
  return r.ok || input.kind === "gerente" ? r : fail(r.error === "Essa pessoa não é da equipe Naya." ? "Não encontramos essa pessoa na equipe Naya." : r.error);
}
export async function revoke(ctx: Ctx, grantId: string): Promise<{ ok: true } | Fail> {
  const o = await open(ctx);
  if (!o.ok) return o;
  const r = await revokeAuthorization(ctx.admin, o.session, ctx.userId, grantId, ctx.now);
  return r.ok ? { ok: true } : fail(r.error);
}

// A IA é injetada (a server action passa a real). Sem nada respondido não há o que organizar.
export async function generate(ctx: Ctx, deps: { chat: Deps["chat"]; runtime: (clientId: string) => Promise<{ chain: unknown[]; underBudget: boolean }> }): Promise<{ ok: true; level: Proposal["level"]; items: number } | Fail> {
  const o = await open(ctx);
  if (!o.ok) return o;
  const now = ctx.now ?? new Date();
  if (!(await actorOf(ctx.admin, o.session, ctx.userId, "preencher", now))) return fail("Você não tem autorização para preencher este onboarding.");
  const state = parseState(o.session.answers);
  if (!Object.values(state.answers).some((a) => a.text) && !state.faq.length) return fail("Responda ao menos uma pergunta antes de gerar a proposta.");
  const existing = await loadExisting(ctx);
  const rt = await deps.runtime(ctx.client.id);
  const proposal = await generateProposal(o.template, state, existing, { chat: deps.chat, clientId: ctx.client.id, companyName: ctx.client.name, chain: rt.chain, underBudget: rt.underBudget });
  const saved = await storeProposal(ctx.admin, o.session, ctx.userId, proposal, now);
  return saved.ok ? { ok: true, level: proposal.level, items: proposal.items.length } : fail(saved.error);
}

export async function decide(ctx: Ctx, itemId: string, input: DecisionInput): Promise<{ ok: true } | Fail> {
  const o = await open(ctx);
  if (!o.ok) return o;
  const r = await saveDecision(ctx.admin, o.session, ctx.userId, itemId, input, ctx.now);
  return r.ok ? { ok: true } : fail(r.error);
}

export async function applyAll(ctx: Ctx): Promise<ApplyOutcome> {
  const o = await open(ctx);
  if (!o.ok) return o;
  return applyReviewed({ admin: ctx.admin, user: ctx.user }, o.session, ctx.userId, ctx.now);
}
