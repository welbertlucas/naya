import "server-only";
import { randomUUID } from "node:crypto";
import { addGrant, can, type Grant, type GrantInput, parseGrants, revokeGrant, type Result, type Scope } from "@/lib/onboarding-auth";
import { createAdminClient } from "@/lib/supabase/admin";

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
};
const COLUMNS = "id, client_id, template_key, status, answers, authorizations, privacy_notice_version, privacy_notice_ack_by, privacy_notice_ack_at, updated_at";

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

// Pode agir? O dono sempre. Os demais: autorização ativa com o escopo, E a condição de base ainda vale (gerente continua com cerebro; equipe Naya continua na equipe).
export async function canAct(db: Db, session: Session, userId: string, scope: Scope, now = new Date()): Promise<boolean> {
  const role = await memberRole(db, session.client_id, userId);
  if (role?.isOwner) return true;
  const grants = parseGrants(session.authorizations);
  if (!can(grants, userId, false, scope, now)) return false;
  const grant = grants.find((g) => g.grantee_user_id === userId && g.scopes.includes(scope) && !g.revoked_at && Date.parse(g.expires_at) > now.getTime());
  if (!grant) return false;
  return grant.grantee_kind === "equipe_naya" ? isNayaStaff(db, userId) : !!role?.hasCerebro;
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
