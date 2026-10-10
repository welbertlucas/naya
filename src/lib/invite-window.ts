// Regra única: um contato não recebe outro convite de pesquisa (NPS tradicional ou pesquisa personalizada,
// manual, de audiência ou automático) nos 30 dias seguintes a qualquer convite anterior. A data relevante é
// created_at de nps_invites / survey_invites. Usada pelo motor automático, pelo convite manual e pela audiência.
export const INVITE_WINDOW_DAYS = 30;
export const INVITE_WINDOW_MS = INVITE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
export const INVITE_WINDOW_MESSAGE = `Este contato já recebeu uma pesquisa nos últimos ${INVITE_WINDOW_DAYS} dias.`;

export const inviteWindowStart = (now: Date = new Date()) => new Date(now.getTime() - INVITE_WINDOW_MS).toISOString();

// Parte do cliente Supabase (sessão ou admin) que o helper usa; o filtro de empresa é sempre aplicado.
type InviteTable = {
  select: (cols: string) => {
    eq: (col: string, v: string) => {
      in: (col: string, v: string[]) => { gte: (col: string, v: string) => PromiseLike<{ data: { contact_id: string | null }[] | null; error: { message: string } | null }> };
    };
  };
};
export type InviteDb = { from: (table: string) => unknown };

// Devolve os contatos (entre `contactIds`) da empresa que têm convite dentro da janela. Em caso de erro de leitura
// lança: nunca trata "não consegui conferir" como "pode enviar".
export async function contactsInsideInviteWindow(db: InviteDb, clientId: string, contactIds: string[], now: Date = new Date()): Promise<Set<string>> {
  const blocked = new Set<string>();
  const since = inviteWindowStart(now);
  for (let i = 0; i < contactIds.length; i += 200) {
    const chunk = contactIds.slice(i, i + 200);
    for (const table of ["nps_invites", "survey_invites"]) {
      const { data, error } = await (db.from(table) as InviteTable).select("contact_id").eq("client_id", clientId).in("contact_id", chunk).gte("created_at", since);
      if (error) throw new Error(`Falha ao conferir o intervalo de convites: ${error.message}`);
      for (const r of data ?? []) if (r.contact_id) blocked.add(r.contact_id);
    }
  }
  return blocked;
}

export async function isInsideInviteWindow(db: InviteDb, clientId: string, contactId: string, now: Date = new Date()): Promise<boolean> {
  return (await contactsInsideInviteWindow(db, clientId, [contactId], now)).has(contactId);
}
