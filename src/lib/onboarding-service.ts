import "server-only";
import { ACADEMIA, type Template, templateQuestions } from "@/lib/brain-templates";
import {
  addFaq, type Alert, type BatchInput, type Existing, isCovered, markNotApplicable, nextStep, type PageInfo, pageMissing, parseState, type Proposal, progress, type ProposalItem, reachable,
  saveBatch, setAnswer, setTriage, skip, type Step, textHash,
} from "@/lib/onboarding-engine";
import { generateProposal, type Deps } from "@/lib/onboarding-proposal-ai";
import { evaluate, type Offering, parseReview, summarize, type Verdict } from "@/lib/onboarding-review";
import { type Grant, type GrantInput, parseGrants } from "@/lib/onboarding-auth";
import {
  acknowledgePrivacyNotice, actorOf, applyReviewed, type ApplyOutcome, type DecisionInput, ensureSession, grantAuthorization, isNayaStaff, loadOpenSession, memberRole, revokeAuthorization,
  saveDecision, saveDecisionsBulk, saveInterviewState, type Session, sessionsAvailable, storeProposal,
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


// ---------- páginas da entrevista (Pacote A) ----------
function buildPages(template: Template, state: ReturnType<typeof parseState>, existing: Existing, requested?: string): { nav: PageNav[]; page: PageView } {
  const { pages, limit } = reachable(template, state, existing);
  const want = pages.findIndex((p) => p.key === requested);
  const idx = want < 0 ? limit : Math.min(want, limit);
  const clamped = want > limit;
  const qs = templateQuestions(template);
  const labelOf = (id: string) => qs.find((q) => q.id === id)?.label ?? template.triage.find((t) => t.id === id)?.label ?? id;
  const covered = (id: string) => { const q = qs.find((x) => x.id === id); return q ? isCovered(q, state, existing) : !!state.triage[id]; };
  const nav: PageNav[] = pages.map((p, i) => ({
    key: p.key, title: p.title, done: p.ids.filter(covered).length, total: p.ids.length, missing: pageMissing(template, state, existing, p).length, open: i <= limit, current: i === idx,
  }));
  const p = pages[idx];
  const page: PageView = {
    key: p.key, title: p.title, intro: p.intro, kind: p.kind, prev: idx > 0 ? pages[idx - 1].key : null, next: idx < pages.length - 1 ? pages[idx + 1].key : null, clamped,
    missing: pageMissing(template, state, existing, p).map((id) => ({ id, label: labelOf(id) })),
  };
  if (p.kind === "triage") page.triage = template.triage.map((t) => ({ id: t.id, label: t.label, options: t.options, value: state.triage[t.id]?.value ?? null }));
  if (p.kind === "questions") {
    page.questions = p.ids.map((id) => qs.find((q) => q.id === id)!).filter((q) => q.layer !== "faq").map((q) => {
      const a = state.answers[q.id], text = a?.text ?? "";
      return { id: q.id, label: q.label, hint: q.hint, required: q.required, confirmation: q.confirmation, essential: q.required === "essencial", text, na: !!a?.na, base: textHash(text), inBrain: !!q.key && (existing.answers[q.key]?.trim().length ?? 0) >= 3, brainText: q.key ? (existing.answers[q.key]?.trim() ?? "").slice(0, 3000) : "" };
    });
    if (p.ids.some((id) => qs.find((q) => q.id === id)?.layer === "faq")) page.faqs = [...state.faq.map((f) => ({ question: f.question })), ...existing.faqs.map((f) => ({ question: f.question }))];
  }
  return { nav, page };
}

// ---------- leitura para a tela ----------
// bulk: se o item pode ser aprovado ou recusado em lote (ainda sem decisão e sem nada que exija a decisão individual: confirmação reforçada, alerta, divergência, valor fora do catálogo).
export type ItemView = ProposalItem & { verdict: Pick<Verdict, "state" | "reasons" | "final" | "conflict">; bulk: { ok: boolean; decided: boolean; why?: string } };
export type QuestionView = { id: string; label: string; hint: string; required: string; confirmation: string; essential: boolean; text: string; na: boolean; base: string; inBrain: boolean; brainText: string };
export type PageView = {
  key: string; title: string; intro: string; kind: PageInfo["kind"]; prev: string | null; next: string | null; clamped: boolean;
  missing: { id: string; label: string }[];
  triage?: { id: string; label: string; options: { value: string; label: string }[]; value: string | null }[];
  questions?: QuestionView[]; faqs?: { question: string }[];
};
export type PageNav = { key: string; title: string; done: number; total: number; missing: number; open: boolean; current: boolean };
export type SessionView = {
  id: string; status: string;
  privacy: { current: string; version: string | null; ackAt: string | null; needsAck: boolean };
  role: { isOwner: boolean; canFill: boolean; canConfirm: boolean; canApply: boolean };
  step: Step | null; progress: ReturnType<typeof progress>; answeredCount: number; pages: PageNav[]; page: PageView;
  proposal: null | { level: Proposal["level"]; notes: string[]; discarded: Proposal["discarded"]; gaps: string[]; items: ItemView[]; summary: { decided: number; total: number; allDecided: boolean; blocked: number; canApply: boolean } };
  grants: (Grant & { label: string })[] | null; // só o dono vê quem foi autorizado
  applied: unknown | null;
};
export type View =
  | { available: false; reason: string }
  | { available: true; template: { key: string; name: string }; session: null; canStart: boolean; lastApplied: { at: string; by_kind: string } | null }
  | { available: true; template: { key: string; name: string }; session: SessionView; canStart: false };

export async function getView(ctx: Ctx, opts: { page?: string } = {}): Promise<View> {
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
    const review = parseReview(raw.review), offerings = await loadOfferings(ctx);
    const sum = summarize(raw.items, review, offerings);
    const bulkOf = (item: ProposalItem): ItemView["bulk"] => {
      if (review.decisions[item.id]) return { ok: false, decided: true };
      const v = evaluate(item, { action: "aprovar", decided_by: "-", decided_at: "-" }, offerings);
      return v.state === "aplicar" || v.state === "igual" ? { ok: true, decided: false } : { ok: false, decided: false, why: v.reasons[0] ?? "Exige a sua decisão individual." };
    };
    proposal = {
      level: raw.level, notes: raw.notes ?? [], discarded: raw.discarded ?? [], gaps: raw.gaps ?? [],
      items: sum.verdicts.map((v) => ({ ...v.item, bulk: bulkOf(v.item), verdict: { state: v.state, reasons: v.reasons, ...(v.final ? { final: v.final } : {}), ...(v.conflict ? { conflict: v.conflict } : {}) } })),
      summary: { decided: sum.decided, total: sum.total, allDecided: sum.allDecided, blocked: sum.blocked.length, canApply: sum.canApply },
    };
  }
  const pageView = buildPages(template, state, existing, opts.page);
  return {
    available: true, template: meta, canStart: false,
    session: {
      id: session.id, status: session.status,
      privacy: { current: PRIVACY_NOTICE_VERSION, version: session.privacy_notice_version, ackAt: session.privacy_notice_ack_at, needsAck },
      role: { isOwner, canFill: !!fill, canConfirm: !!confirm, canApply: !!apply },
      step: nextStep(template, state, existing), progress: progress(template, state, existing), pages: pageView.nav, page: pageView.page,
      answeredCount: Object.keys(state.answers).length + Object.keys(state.triage).length + state.faq.length,
      proposal, grants: isOwner ? await labelGrants(ctx, parseGrants(session.authorizations)) : null, applied: session.applied ?? null,
    },
  };
}


// ---------- aviso no painel (só para o dono) ----------
export type NoticeState =
  | { kind: "start" }
  | { kind: "continue"; done: number; total: number; step: number; steps: number; stepTitle: string }
  | { kind: "review"; decided: number; total: number }
  | { kind: "applied"; at: string };

// Estado curto do onboarding para lembrar o DONO de começar, continuar ou revisar, e para oferecer "Atualizar" depois de concluído. Devolve null quando não há o que mostrar: segmento sem modelo,
// tabela ainda não aplicada, ou quem pergunta não é o dono (gerente e equipe só entram na tela com autorização do dono; o lembrete não é para eles). Não grava nada.
export async function notice(ctx: Ctx): Promise<NoticeState | null> {
  const template = templateFor(ctx.client.segment);
  if (!template) return null;
  try {
    if (!(await sessionsAvailable(ctx.admin))) return null;
    const role = await memberRole(ctx.admin, ctx.client.id, ctx.userId);
    if (!role?.isOwner) return null;
    const session = await loadOpenSession(ctx.admin, ctx.client.id, template.key);
    if (!session) {
      const { data: last } = await ctx.admin.from("onboarding_sessions").select("applied_at").eq("client_id", ctx.client.id).eq("template_key", template.key).eq("status", "aplicado").order("applied_at", { ascending: false }).limit(1).maybeSingle();
      const at = (last as { applied_at: string | null } | null)?.applied_at;
      return at ? { kind: "applied", at } : { kind: "start" };
    }
    const raw = session.proposal as (Proposal & { review?: unknown }) | null | undefined;
    if (raw && Array.isArray(raw.items) && raw.items.length) return { kind: "review", decided: Object.keys(parseReview(raw.review).decisions).length, total: raw.items.length };
    const existing = await loadExisting(ctx);
    const state = parseState(session.answers);
    const { pages, limit } = reachable(template, state, existing);
    const p = progress(template, state, existing);
    return { kind: "continue", done: p.done, total: p.total, step: limit + 1, steps: pages.length, stepTitle: pages[limit].title };
  } catch {
    return null; // lembrete é opcional: erro de leitura não pode derrubar o painel
  }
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

// Salva o bloco de perguntas da página aberta. Regras: o aviso de privacidade já foi lido (conferido na camada de dados); em branco não apaga; resposta que mudou desde que a página foi aberta
// não é sobrescrita; se já existe uma proposta, mudar resposta a descarta (e a revisão), então isso só acontece com a confirmação explícita (discardProposal).
export type BlockResult = {
  ok: true; saved: number; unchanged: number; conflicts: { id: string; label: string }[]; tooShort: { id: string; label: string }[]; refused: number;
  alerts: { id: string; label: string; notes: string[] }[]; missing: { id: string; label: string }[]; next: string; discardedProposal: boolean;
};
export async function saveBlock(ctx: Ctx, input: { page: string; go: "salvar" | "continuar"; discardProposal?: boolean } & BatchInput): Promise<BlockResult | Fail> {
  const o = await open(ctx);
  if (!o.ok) return o;
  const now = ctx.now ?? new Date();
  const actor = await actorOf(ctx.admin, o.session, ctx.userId, "preencher", now);
  if (!actor) return fail("Você não tem autorização para preencher este onboarding.");
  const who = { by: ctx.userId, by_kind: actor.by_kind, ...(actor.grant_id ? { grant_id: actor.grant_id } : {}) };
  const state = parseState(o.session.answers);
  const existing = await loadExisting(ctx);
  const pages = reachable(o.template, state, existing).pages;
  const page = pages.find((p) => p.key === input.page);
  if (!page || page.kind === "generate") return fail("Página desconhecida.");
  const r = saveBatch(o.template, state, new Set(page.ids), input, who, now);
  const changed = r.saved.length > 0, hadProposal = !!o.session.proposal;
  if (changed && hadProposal && !input.discardProposal) return fail("Já existe uma proposta gerada. Mudar respostas descarta a proposta e a revisão: marque que está de acordo e salve de novo, ou deixe as respostas como estão.");
  if (changed) {
    const saved = await saveInterviewState(ctx.admin, o.session, ctx.userId, r.state, now);
    if (!saved.ok) return fail(saved.error);
  }
  const qs = templateQuestions(o.template);
  const labelOf = (id: string) => qs.find((q) => q.id === id)?.label ?? o.template.triage.find((t) => t.id === id)?.label ?? id;
  const after = reachable(o.template, r.state, existing);
  const here = after.pages.find((p) => p.key === input.page) ?? page;
  const missing = pageMissing(o.template, r.state, existing, here).map((id) => ({ id, label: labelOf(id) }));
  const idx = after.pages.findIndex((p) => p.key === here.key);
  const next = input.go === "continuar" && !missing.length ? after.pages[Math.min(idx + 1, after.pages.length - 1)].key : here.key;
  return {
    ok: true, saved: r.saved.length, unchanged: r.unchanged.length, refused: r.refused.length, missing, next, discardedProposal: changed && hadProposal,
    conflicts: r.conflicts.map((id) => ({ id, label: labelOf(id) })), tooShort: r.tooShort.map((id) => ({ id, label: labelOf(id) })),
    alerts: Object.entries(r.alerts).filter(([, a]) => a.length).map(([id, a]) => ({ id, label: labelOf(id), notes: a.map((x) => x.note) })),
  };
}

// Revisão em lote: aprova ou recusa os itens marcados que ainda não têm decisão. Aprovar em lote só vale para o que não exige decisão individual (confirmação reforçada, alerta, divergência com o
// Cérebro, valor fora do catálogo); esses ficam de fora e são contados. "elegiveis" aprova todos os livres, sem precisar marcar um por um.
export async function decideBulk(ctx: Ctx, input: { action: "aprovar" | "recusar"; ids: string[]; allEligible?: boolean }): Promise<{ ok: true; done: number; skipped: number } | Fail> {
  const o = await open(ctx);
  if (!o.ok) return o;
  const raw = o.session.proposal as (Proposal & { review?: unknown }) | null | undefined;
  if (!raw || !Array.isArray(raw.items)) return fail("Não há proposta aberta para revisar.");
  const review = parseReview(raw.review);
  const offerings = await loadOfferings(ctx);
  const free = (i: ProposalItem) => {
    if (review.decisions[i.id]) return false;
    if (input.action === "recusar") return true;
    const v = evaluate(i, { action: "aprovar", decided_by: "-", decided_at: "-" }, offerings);
    return v.state === "aplicar" || v.state === "igual";
  };
  const wanted = input.allEligible ? raw.items : raw.items.filter((i) => input.ids.includes(i.id));
  if (!wanted.length) return fail("Marque pelo menos um item.");
  const ok = wanted.filter(free);
  if (!ok.length) return fail("Nenhum dos itens marcados pode ser decidido em lote: eles exigem a sua decisão individual ou já foram decididos.");
  const r = await saveDecisionsBulk(ctx.admin, o.session, ctx.userId, ok.map((i) => i.id), input.action, ctx.now);
  return r.ok ? { ok: true, done: ok.length, skipped: wanted.length - ok.length } : fail(r.error);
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
