// F57, fase 1 (telas): quem pode LER a lista de contatos e o Dashboard. Regra de interface; o banco ainda é por empresa (a policy vem na fase 2).
// Decisão do dono (23/10/2026): contatos = uma das permissões abaixo (cada uma usa o contato no seu fluxo); Dashboard = ao menos uma permissão operacional.
// "*" (dono e equipe Naya) passa em tudo, como em hasPerm.
export const CONTACT_READ_PERMS = ["clientes", "conversas", "agenda", "radar", "campanhas"] as const;
export const DASHBOARD_PERMS = ["conversas", "radar", "agenda", "clientes", "nps", "relatorios", "campanhas"] as const;

const hasAnyOf = (perms: string[], list: readonly string[]) => perms.includes("*") || list.some((p) => perms.includes(p));

export const canReadContacts = (perms: string[]) => hasAnyOf(perms, CONTACT_READ_PERMS);
export const canSeeDashboard = (perms: string[]) => hasAnyOf(perms, DASHBOARD_PERMS);
