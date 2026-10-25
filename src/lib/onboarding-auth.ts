// Onboarding Inteligente (F1), fatia 3: a autorização do dono. Regra do dono (24/10/2026, docs/DESENHO_ONBOARDING_INTELIGENTE.md, seção 8.4): preencher e confirmar o
// questionário é obrigação do DONO da empresa; o gerente ou a equipe Naya só atuam com uma autorização que o dono registrou no sistema. Este módulo é código puro
// (sem banco, sem relógio global): valida, cria, revoga e confere as autorizações guardadas em onboarding_sessions.authorizations. Quem grava é a camada de dados
// (src/lib/onboarding-sessions-data.ts), sempre pelo servidor.
//
// Acesso administrativo (is_staff) e a permissão cerebro NÃO autorizam sozinhos o Onboarding; a autorização vale só para o Onboarding e não amplia permissões.

export const SCOPES = ["preencher", "aplicar", "confirmar_reforcados"] as const;
export type Scope = (typeof SCOPES)[number];
export const GRANTEE_KINDS = ["gerente", "equipe_naya"] as const;
export type GranteeKind = (typeof GRANTEE_KINDS)[number];

// Validade: proposta de produto (a confirmar pelo dono). A autorização sempre tem prazo; sem prazo ela não existe.
export const AUTH_DEFAULT_DAYS = 7;
export const AUTH_MAX_DAYS = 30;
export const AUTH_MAX_ENTRIES = 50; // limita o jsonb: as encerradas mais antigas saem primeiro

export type Grant = {
  id: string;
  grantee_user_id: string;
  grantee_kind: GranteeKind;
  scopes: Scope[];
  granted_by: string;
  granted_at: string; // ISO
  expires_at: string; // ISO
  revoked_at?: string;
  revoked_by?: string;
  revoked_reason?: "revogada" | "substituida";
};

export type GrantInput = { granteeUserId: string; granteeKind: GranteeKind; scopes: readonly string[]; expiresAt?: string };
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const DAY = 86400000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isIso = (s: unknown): s is string => typeof s === "string" && !Number.isNaN(Date.parse(s));
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

// Lê o jsonb com desconfiança: entrada fora do formato é ignorada, nunca vira autorização.
export function parseGrants(raw: unknown): Grant[] {
  if (!Array.isArray(raw)) return [];
  const out: Grant[] = [];
  for (const g of raw) {
    if (!g || typeof g !== "object") continue;
    const x = g as Record<string, unknown>;
    if (typeof x.id !== "string" || typeof x.grantee_user_id !== "string" || !UUID.test(x.grantee_user_id) || typeof x.granted_by !== "string") continue;
    if (!GRANTEE_KINDS.includes(x.grantee_kind as GranteeKind)) continue;
    if (!Array.isArray(x.scopes) || !x.scopes.length || !x.scopes.every((s) => SCOPES.includes(s as Scope))) continue;
    if (!isIso(x.granted_at) || !isIso(x.expires_at)) continue;
    const grant: Grant = {
      id: x.id, grantee_user_id: x.grantee_user_id, grantee_kind: x.grantee_kind as GranteeKind, scopes: [...new Set(x.scopes as Scope[])],
      granted_by: x.granted_by, granted_at: x.granted_at, expires_at: x.expires_at,
    };
    if (isIso(x.revoked_at)) {
      grant.revoked_at = x.revoked_at;
      if (typeof x.revoked_by === "string") grant.revoked_by = x.revoked_by;
      if (x.revoked_reason === "revogada" || x.revoked_reason === "substituida") grant.revoked_reason = x.revoked_reason;
    }
    out.push(grant);
  }
  return out;
}

export const isActive = (g: Grant, now: Date) => !g.revoked_at && Date.parse(g.expires_at) > now.getTime();

export function activeGrants(grants: Grant[], now: Date): Grant[] {
  return grants.filter((g) => isActive(g, now));
}

// Cria uma autorização. Só o dono concede: quem chama já provou que é o dono (a camada de dados confere no banco); aqui a regra é de forma e de limites.
export function addGrant(existing: Grant[], ownerUserId: string, input: GrantInput, now: Date, newId: () => string): Result<{ grants: Grant[]; grant: Grant }> {
  if (!UUID.test(input.granteeUserId)) return fail("Pessoa inválida.");
  if (input.granteeUserId === ownerUserId) return fail("O dono não precisa de autorização para preencher.");
  if (!GRANTEE_KINDS.includes(input.granteeKind)) return fail("Tipo de pessoa inválido.");
  const scopes = [...new Set(input.scopes)];
  if (!scopes.length) return fail("Escolha o que a pessoa pode fazer.");
  if (!scopes.every((s): s is Scope => SCOPES.includes(s as Scope))) return fail("Permissão inválida.");
  const expires = input.expiresAt ?? new Date(now.getTime() + AUTH_DEFAULT_DAYS * DAY).toISOString();
  if (!isIso(expires)) return fail("Validade inválida.");
  if (Date.parse(expires) <= now.getTime()) return fail("A validade precisa ser no futuro.");
  if (Date.parse(expires) > now.getTime() + AUTH_MAX_DAYS * DAY) return fail(`A validade máxima é de ${AUTH_MAX_DAYS} dias.`);

  const grant: Grant = {
    id: newId(), grantee_user_id: input.granteeUserId, grantee_kind: input.granteeKind, scopes: SCOPES.filter((s) => scopes.includes(s)),
    granted_by: ownerUserId, granted_at: now.toISOString(), expires_at: new Date(Date.parse(expires)).toISOString(),
  };
  // Uma autorização ativa por pessoa: a nova substitui a anterior (que fica no histórico, marcada como substituída).
  const next = existing.map((g) => (isActive(g, now) && g.grantee_user_id === grant.grantee_user_id
    ? { ...g, revoked_at: now.toISOString(), revoked_by: ownerUserId, revoked_reason: "substituida" as const } : g));
  next.push(grant);
  // Limite do jsonb: descarta as encerradas mais antigas; se ainda passar, recusa (nunca descarta uma ativa).
  while (next.length > AUTH_MAX_ENTRIES) {
    const i = next.findIndex((g) => !isActive(g, now));
    if (i < 0) return fail("Há autorizações ativas demais. Revogue alguma antes de conceder outra.");
    next.splice(i, 1);
  }
  return { ok: true, value: { grants: next, grant } };
}

export function revokeGrant(existing: Grant[], ownerUserId: string, grantId: string, now: Date): Result<Grant[]> {
  const g = existing.find((x) => x.id === grantId);
  if (!g) return fail("Autorização não encontrada.");
  if (g.revoked_at) return fail("Essa autorização já foi revogada.");
  return { ok: true, value: existing.map((x) => (x.id === grantId ? { ...x, revoked_at: now.toISOString(), revoked_by: ownerUserId, revoked_reason: "revogada" as const } : x)) };
}

// O dono faz tudo sem autorização extra. Os demais precisam de uma autorização ATIVA (não revogada, não vencida) com o escopo pedido. Ter perfil de gerente, a permissão
// cerebro ou ser da equipe Naya não basta; as condições de base (gerente com cerebro, equipe Naya de fato) são conferidas pela camada de dados.
export function can(grants: Grant[], actorUserId: string, isOwner: boolean, scope: Scope, now: Date): boolean {
  if (isOwner) return true;
  return grants.some((g) => g.grantee_user_id === actorUserId && g.scopes.includes(scope) && isActive(g, now));
}
