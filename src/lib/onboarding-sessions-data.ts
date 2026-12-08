import "server-only";
import { randomUUID } from "node:crypto";
import { addGrant, can, type Grant, type GrantInput, parseGrants, revokeGrant, type Result, type Scope } from "@/lib/onboarding-auth";
import { type Actor, normalize, type Proposal, type ProposalItem, type State } from "@/lib/onboarding-engine";
import { type Decision, parseReview, type Review, summarize } from "@/lib/onboarding-review";
import { createAdminClient } from "@/lib/supabase/admin";
import { plural } from "@/lib/format";

// Onboarding Inteligente (F1), fatia 3: leitura e escrita da sessão de onboarding e da autorização do dono. Roda com a chave do servidor (a tabela não aceita escrita de
// usuário, de propósito: migração 20261214000015), então TODA regra de quem pode fazer o quê é conferida AQUI, no banco, a cada chamada. Nada é reaproveitado de uma
// checagem anterior, e nada depende de o chamador dizer quem é o dono.
//
// Sem embeds do PostgREST (a lição do B4: embed ambíguo falha só em produção): cada leitura é uma consulta simples.

type Db = ReturnType<typeof createAdminClient>;
export const OPEN_STATUSES = ["rascunho", "respondido", "proposto", "revisado"] as const;

export type Session = {
  id: string; client_id: string; template_key: string; status: string; answers: Record<string, unknown>; authorizations: unknown;
  privacy_notice_version: string | null; privacy_notice_ack_by: string | null; privacy_notice_ack_at: string | null; updated_at: string;
  proposal?: unknown; applied?: unknown; cost_micros?: number | null; ai_provider?: string | null;
};
const COLUMNS = "id, client_id, template_key, status, answers, authorizations, privacy_notice_version, privacy_notice_ack_by, privacy_notice_ack_at, updated_at, proposal, applied, cost_micros, ai_provider";

// Quem é quem, direto no banco (o dono é o perfil is_owner; gerente é qualquer outro membro com a permissão cerebro; equipe Naya está em naya_staff).
export async function memberRole(db: Db, clientId: string, userId: string): Promise<{ isOwner: boolean; hasCerebro: boolean } | null> {
  const { data: m } = await db.from("members").select("role_id").eq("client_id", clientId).eq("user_id", userId).maybeSingle();
  if (!m?.role_id) return null;
  const { data: r } = await db.from("roles").select("is_owner, perms").eq("id", m.role_id).eq("client_id", clientId).maybeSingle();
  if (!r) return null;
  const perms = (r.perms as string[] | null) ?? [];
  return { isOwner: r.is_owner === true, hasCerebro: r.is_owner === true || perms.includes("cerebro") };
}
export async function isNayaStaff(db: Db, userId: string): Promise<boolean> {
  const { data } = await db.from("naya_staff").select("user_id").eq("user_id", userId).maybeSingle();
  return !!data;
}

// A tabela existe neste banco? (a migration 20261214000015 pode ainda não ter sido aplicada). Consulta um id que não existe: só dá erro se a tabela não existir.
export async function sessionsAvailable(db: Db): Promise<boolean> {
  const { error } = await db.from("onboarding_sessions").select("id").eq("client_id", "00000000-0000-0000-0000-000000000000").maybeSingle();
  return !error;
}

export async function loadOpenSession(db: Db, clientId: string, templateKey: string): Promise<Session | null> {
  const { data } = await db.from("onboarding_sessions").select(COLUMNS).eq("client_id", clientId).eq("template_key", templateKey).in("status", [...OPEN_STATUSES]).maybeSingle();
  return (data as Session | null) ?? null;
}

// Cria a sessão em andamento se ainda não houver (uma por empresa e modelo; o índice único decide a corrida).
export async function ensureSession(db: Db, clientId: string, templateKey: string, userId: string): Promise<Session | null> {
  const found = await loadOpenSession(db, clientId, templateKey);
  if (found) return found;
  const { data: created } = await db.from("onboarding_sessions").insert({ client_id: clientId, template_key: templateKey, created_by: userId }).select(COLUMNS).maybeSingle();
  return (created as Session | null) ?? loadOpenSession(db, clientId, templateKey);
}

// Quem age e em que condição (null = não pode). O dono sempre; os demais: autorização ativa com o escopo, E a condição de base ainda vale (gerente continua com cerebro; equipe Naya
// continua na equipe). Devolve também o tipo (empresa ou equipe Naya) e a autorização usada, para ficarem registrados.
export async function actorOf(db: Db, session: Session, userId: string, scope: Scope, now = new Date()): Promise<{ by_kind: Actor; grant_id?: string } | null> {
  const role = await memberRole(db, session.client_id, userId);
  if (role?.isOwner) return { by_kind: "empresa" };
  const grants = parseGrants(session.authorizations);
  if (!can(grants, userId, false, scope, now)) return null;
  const grant = grants.find((g) => g.grantee_user_id === userId && g.scopes.includes(scope) && !g.revoked_at && Date.parse(g.expires_at) > now.getTime());
  if (!grant) return null;
  const base = grant.grantee_kind === "equipe_naya" ? await isNayaStaff(db, userId) : !!role?.hasCerebro;
  return base ? { by_kind: grant.grantee_kind === "equipe_naya" ? "equipe_naya" : "empresa", grant_id: grant.id } : null;
}
export async function canAct(db: Db, session: Session, userId: string, scope: Scope, now = new Date()): Promise<boolean> {
  return (await actorOf(db, session, userId, scope, now)) !== null;
}

// Troca com checagem de versão (updated_at): se outra pessoa mexeu no meio do caminho, nada é gravado e o chamador tenta de novo.
async function save(db: Db, session: Session, patch: Record<string, unknown>, now: Date): Promise<Result<Session>> {
  const { data } = await db.from("onboarding_sessions").update({ ...patch, updated_at: now.toISOString() })
    .eq("id", session.id).eq("client_id", session.client_id).eq("updated_at", session.updated_at).select(COLUMNS).maybeSingle();
  return data ? { ok: true, value: data as Session } : { ok: false, error: "A sessão mudou enquanto você mexia. Recarregue e tente de novo." };
}

// Só o dono concede e revoga. A pessoa autorizada precisa ser da empresa com a permissão cerebro (gerente) ou da equipe Naya.
export async function grantAuthorization(db: Db, session: Session, ownerUserId: string, input: GrantInput, now = new Date()): Promise<Result<Grant>> {
  const owner = await memberRole(db, session.client_id, ownerUserId);
  if (!owner?.isOwner) return { ok: false, error: "Só o dono da empresa pode autorizar." };
  if (input.granteeKind === "equipe_naya") {
    if (!(await isNayaStaff(db, input.granteeUserId))) return { ok: false, error: "Essa pessoa não é da equipe Naya." };
  } else {
    const g = await memberRole(db, session.client_id, input.granteeUserId);
    if (!g) return { ok: false, error: "Essa pessoa não faz parte da empresa." };
    if (!g.hasCerebro) return { ok: false, error: "Essa pessoa precisa ter a permissão do Cérebro da IA." };
  }
  const added = addGrant(parseGrants(session.authorizations), ownerUserId, input, now, randomUUID);
  if (!added.ok) return added;
  const saved = await save(db, session, { authorizations: added.value.grants }, now);
  return saved.ok ? { ok: true, value: added.value.grant } : saved;
}

export async function revokeAuthorization(db: Db, session: Session, ownerUserId: string, grantId: string, now = new Date()): Promise<Result<true>> {
  const owner = await memberRole(db, session.client_id, ownerUserId);
  if (!owner?.isOwner) return { ok: false, error: "Só o dono da empresa pode revogar." };
  const next = revokeGrant(parseGrants(session.authorizations), ownerUserId, grantId, now);
  if (!next.ok) return next;
  const saved = await save(db, session, { authorizations: next.value }, now);
  return saved.ok ? { ok: true, value: true } : saved;
}

// Registra que a pessoa leu o aviso de privacidade (quem, quando e qual versão). Leitura do aviso NÃO é consentimento. Quem pode: quem pode preencher.
export async function acknowledgePrivacyNotice(db: Db, session: Session, userId: string, version: string, now = new Date()): Promise<Result<Session>> {
  const v = version.trim();
  if (!v || v.length > 40) return { ok: false, error: "Versão do aviso inválida." };
  if (!(await canAct(db, session, userId, "preencher", now))) return { ok: false, error: "Você não tem autorização para preencher este onboarding." };
  if (session.privacy_notice_version === v && session.privacy_notice_ack_by === userId && session.privacy_notice_ack_at) return { ok: true, value: session };
  return save(db, session, { privacy_notice_version: v, privacy_notice_ack_by: userId, privacy_notice_ack_at: now.toISOString() }, now);
}

// ---------- respostas, proposta, revisão e aplicação ----------
const isOpen = (s: Session) => (OPEN_STATUSES as readonly string[]).includes(s.status);
const NO_RIGHT = (what: string) => ({ ok: false as const, error: `Você não tem autorização para ${what} neste onboarding.` });
const CLOSED = { ok: false as const, error: "Esta sessão já foi encerrada." };

// Salva as respostas da entrevista. Se já havia proposta, ela deixa de refletir as respostas: é descartada e a sessão volta para "respondido" (a revisão se refaz).
export async function saveInterviewState(db: Db, session: Session, userId: string, state: State, now = new Date()): Promise<Result<Session>> {
  if (!isOpen(session)) return CLOSED;
  if (!(await canAct(db, session, userId, "preencher", now))) return NO_RIGHT("preencher");
  // O aviso de privacidade vem ANTES de qualquer resposta (registrado com versão, quem e quando); a tela também mostra, mas a regra vale aqui, no nível mais baixo.
  if (!session.privacy_notice_ack_at || !session.privacy_notice_version) return { ok: false, error: "Leia o aviso de privacidade antes de começar." };
  const patch: Record<string, unknown> = { answers: state };
  if (session.proposal) { patch.proposal = null; patch.status = "respondido"; }
  return save(db, session, patch, now);
}

// Guarda a proposta gerada (básica ou com IA) e abre a revisão do zero.
export async function storeProposal(db: Db, session: Session, userId: string, proposal: Proposal, now = new Date()): Promise<Result<Session>> {
  if (!isOpen(session)) return CLOSED;
  if (!(await canAct(db, session, userId, "preencher", now))) return NO_RIGHT("preencher");
  return save(db, session, {
    proposal: { ...proposal, review: { decisions: {} } }, status: "proposto", ai_provider: proposal.provider ?? session.ai_provider ?? null,
    cost_micros: Number(session.cost_micros ?? 0) + Math.max(0, Math.round(proposal.cost_micros ?? 0)),
  }, now);
}

export type DecisionInput = { action: "aprovar" | "recusar"; text?: string; resolution?: "manter" | "substituir"; ackAlerts?: boolean; confirm?: boolean; ackCatalog?: boolean };
const proposalItems = (session: Session): ProposalItem[] => {
  const p = session.proposal as { items?: unknown } | null | undefined;
  return Array.isArray(p?.items) ? (p!.items as ProposalItem[]) : [];
};

// Decisão humana sobre UM item. Aprovar, recusar e editar exigem "preencher"; CONFIRMAR um item reforçado e validar um valor fora do catálogo exigem o escopo de confirmar.
// A confirmação é gravada aqui pelo servidor (nunca vem do cliente) e some se o texto for decidido de novo sem ela.
export async function saveDecision(db: Db, session: Session, userId: string, itemId: string, input: DecisionInput, now = new Date()): Promise<Result<Session>> {
  if (!isOpen(session) || !["proposto", "revisado"].includes(session.status)) return { ok: false, error: "Não há proposta aberta para revisar." };
  const actor = await actorOf(db, session, userId, "preencher", now);
  if (!actor) return NO_RIGHT("revisar");
  const items = proposalItems(session);
  if (!items.some((i) => i.id === itemId)) return { ok: false, error: "Item desconhecido." };
  if (input.action !== "aprovar" && input.action !== "recusar") return { ok: false, error: "Decisão inválida." };
  let confirmer: { by_kind: Actor; grant_id?: string } | null = null;
  if (input.confirm || input.ackCatalog) {
    confirmer = await actorOf(db, session, userId, "confirmar_reforcados", now);
    if (!confirmer) return NO_RIGHT("confirmar itens");
  }
  const decision: Decision = { action: input.action, decided_by: userId, decided_at: now.toISOString() };
  const text = input.text?.trim().slice(0, 3000);
  if (text) decision.text = text;
  if (input.resolution === "manter" || input.resolution === "substituir") decision.resolution = input.resolution;
  if (input.ackAlerts) decision.ack_alerts = true;
  if (input.ackCatalog && confirmer) decision.ack_catalog = true;
  if (input.confirm && confirmer) decision.confirmed = { by: userId, by_kind: confirmer.by_kind, at: now.toISOString(), ...(confirmer.grant_id ? { grant_id: confirmer.grant_id } : {}) };
  const proposal = session.proposal as Record<string, unknown>;
  const review: Review = parseReview(proposal.review);
  review.decisions[itemId] = decision;
  const all = items.every((i) => review.decisions[i.id]);
  return save(db, session, { proposal: { ...proposal, review }, status: all ? "revisado" : "proposto" }, now);
}

// Decisão em lote (Pacote A): grava UMA vez as decisões simples (aprovar ou recusar) de vários itens ainda sem decisão. Quem decide em lote precisa do mesmo direito de revisar de uma decisão
// individual. Nunca confirma item reforçado, nunca abranda alerta e nunca resolve divergência: o chamador só passa os ids que a revisão já considera livres de qualquer uma dessas coisas.
export async function saveDecisionsBulk(db: Db, session: Session, userId: string, itemIds: string[], action: "aprovar" | "recusar", now = new Date()): Promise<Result<Session>> {
  if (!isOpen(session) || !["proposto", "revisado"].includes(session.status)) return { ok: false, error: "Não há proposta aberta para revisar." };
  const actor = await actorOf(db, session, userId, "preencher", now);
  if (!actor) return NO_RIGHT("revisar");
  if (action !== "aprovar" && action !== "recusar") return { ok: false, error: "Decisão inválida." };
  const items = proposalItems(session);
  const proposal = session.proposal as Record<string, unknown>;
  const review: Review = parseReview(proposal.review);
  for (const id of itemIds) {
    if (!items.some((i) => i.id === id) || review.decisions[id]) continue; // desconhecido ou já decidido: não mexe
    review.decisions[id] = { action, decided_by: userId, decided_at: now.toISOString() };
  }
  const all = items.every((i) => review.decisions[i.id]);
  return save(db, session, { proposal: { ...proposal, review }, status: all ? "revisado" : "proposto" }, now);
}

export type ItemResult = { id: string; key: string | null; action: "criado" | "substituido" | "igual" | "duplicada" | "conflito" | "falhou"; approved_text: string; applied_text?: string; item_id?: string; error?: string };
export type ApplyOutcome = { ok: true; results: ItemResult[]; session: Session } | { ok: false; error: string; results?: ItemResult[] };

// Aplica ao Cérebro SÓ o que foi revisado, sem aplicação parcial por engano: precisa de todos os itens decididos e nenhum bloqueado. Escreve no Cérebro com a conexão do PRÓPRIO
// usuário (o histórico do banco guarda quem foi, e a RLS confere a permissão de novo) e na sessão com a do servidor. Nunca sobrescreve conteúdo que mudou depois da proposta.
export async function applyReviewed(deps: { admin: Db; user: Db }, session: Session, userId: string, now = new Date()): Promise<ApplyOutcome> {
  const { admin, user } = deps;
  if (session.status !== "revisado") return { ok: false, error: "A revisão ainda não está completa." };
  const actor = await actorOf(admin, session, userId, "aplicar", now);
  if (!actor) return NO_RIGHT("aplicar");
  const { data: offs } = await admin.from("offerings").select("name, price, promo_price").eq("client_id", session.client_id).eq("active", true);
  const items = proposalItems(session);
  const review = parseReview((session.proposal as Record<string, unknown>)?.review);
  const sum = summarize(items, review, (offs ?? []) as never);
  if (!sum.allDecided) return { ok: false, error: "Há itens sem decisão." };
  if (sum.blocked.length) return { ok: false, error: `Há ${sum.blocked.length} ${plural(sum.blocked.length, "item bloqueado", "itens bloqueados")}: ${sum.blocked.slice(0, 3).map((v) => `${v.item.id} (${v.reasons[0]})`).join("; ")}` };

  const results: ItemResult[] = [];
  const { data: faqRows } = await user.from("brain_items").select("id, question").eq("client_id", session.client_id).eq("layer", "faq");
  const faqSeen = new Set(((faqRows ?? []) as { question: string | null }[]).map((f) => normalize(f.question ?? "")));
  for (const v of sum.verdicts) {
    if (v.state === "igual") { results.push({ id: v.item.id, key: v.item.key, action: "igual", approved_text: v.final ?? v.item.text }); continue; }
    if (v.state !== "aplicar" || !v.final) continue; // recusado ou mantido: nada a gravar
    const it = v.item;
    const base = { id: it.id, key: it.key, approved_text: v.final };
    const source = it.origin === "sugerida_ia" ? "suggested" : "interview";
    try {
      if (it.layer === "faq") {
        const q = it.question ?? "";
        if (faqSeen.has(normalize(q))) { results.push({ ...base, action: "duplicada" }); continue; }
        const { data, error } = await user.from("brain_items").insert({ client_id: session.client_id, layer: "faq", question: q.slice(0, 300), answer: v.final, source, approved: true, updated_by: userId }).select("id").maybeSingle();
        if (error || !data) { results.push({ ...base, action: "falhou", error: "Não foi possível gravar." }); continue; }
        faqSeen.add(normalize(q));
        results.push({ ...base, action: "criado", applied_text: v.final, item_id: (data as { id: string }).id });
        continue;
      }
      const { data: live } = await user.from("brain_items").select("id, answer, updated_at").eq("client_id", session.client_id).eq("key", it.key!).maybeSingle();
      const cur = live as { id: string; answer: string; updated_at: string } | null;
      if (!cur) {
        const { data, error } = await user.from("brain_items").insert({ client_id: session.client_id, layer: it.layer, key: it.key, question: it.label, answer: v.final, source, approved: true, updated_by: userId }).select("id").maybeSingle();
        results.push(error || !data ? { ...base, action: "falhou", error: "Não foi possível gravar." } : { ...base, action: "criado", applied_text: v.final, item_id: (data as { id: string }).id });
        continue;
      }
      if (normalize(cur.answer) === normalize(v.final)) { results.push({ ...base, action: "igual", item_id: cur.id }); continue; }
      // Só substitui o que a pessoa VIU: se o Cérebro mudou depois da proposta, não sobrescreve e pede nova revisão.
      if (v.change !== "diverge" || normalize(cur.answer) !== normalize(it.existing ?? "")) { results.push({ ...base, action: "conflito", item_id: cur.id, error: "O Cérebro mudou depois da proposta. Gere a proposta de novo." }); continue; }
      const { data, error } = await user.from("brain_items").update({ answer: v.final, question: it.label, source, approved: true, updated_by: userId, updated_at: now.toISOString() })
        .eq("id", cur.id).eq("client_id", session.client_id).eq("updated_at", cur.updated_at).select("id").maybeSingle();
      results.push(error || !data ? { ...base, action: "conflito", item_id: cur.id, error: "O item mudou enquanto era gravado." } : { ...base, action: "substituido", applied_text: v.final, item_id: cur.id });
    } catch {
      results.push({ ...base, action: "falhou", error: "Não foi possível gravar." });
    }
  }

  const bad = results.filter((r) => r.action === "falhou" || r.action === "conflito");
  const proposal = session.proposal as Record<string, unknown>;
  if (bad.length) {
    // O que já foi gravado fica (e uma nova tentativa o reconhece como "igual"); a sessão segue em revisão com o registro da tentativa.
    await save(admin, session, { proposal: { ...proposal, review: { ...review, last_attempt: { at: now.toISOString(), by: userId, results } } } }, now);
    return { ok: false, error: `${bad.length} ${plural(bad.length, "item não foi aplicado", "itens não foram aplicados")}.`, results };
  }
  const approvedBy = [...new Set(Object.values(review.decisions).flatMap((d) => [d.decided_by, ...(d.confirmed ? [d.confirmed.by] : [])]))];
  const applied = { applied_by: userId, applied_by_kind: actor.by_kind, ...(actor.grant_id ? { grant_id: actor.grant_id } : {}), approved_by: approvedBy, results, applied_at: now.toISOString(), outcome: "sucesso" };
  const saved = await save(admin, session, { status: "aplicado", applied, applied_at: now.toISOString() }, now);
  return saved.ok ? { ok: true, results, session: saved.value } : { ok: false, error: saved.error, results };
}
