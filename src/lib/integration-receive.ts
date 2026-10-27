import { CHARGE_EVENT_TYPES, linkCheck, MAX_BODY, overLimit, parseEvent, phoneTail, verifySignature, type EventType, type LinkCheck } from "@/lib/integration-events";

// Gatilho por webhook, fatia 1: recebe um aviso, confere a assinatura, valida, aplica o limite e REGISTRA. Não envia mensagem nenhuma. O acesso ao banco entra por uma interface pequena
// (`Store`), então tudo aqui roda em teste sem banco. Falha de autenticação, integração desconhecida, pausada e chave ilegível dão a MESMA resposta (401): não revela o que existe.
export type Endpoint = { id: string; client_id: string; status: string; per_minute: number; link_domains: string[] };
export type EventRow = {
  client_id: string; endpoint_id: string; external_id: string; event_type: EventType; is_test: boolean; status: "registrado" | "contato_desconhecido" | "contato_descadastrado" | "recusado";
  reason: string | null; contact_id: string | null; contact_phone_tail: string | null; payload: Record<string, unknown>;
};
export type Store = {
  endpoint(id: string): Promise<Endpoint | null>;
  signingKey(endpoint: Endpoint): Promise<string | null>; // a chave já aberta (decifrada); null se não há ou se está ilegível
  recentCount(endpointId: string, sinceIso: string, upTo: number): Promise<number>;
  findContact(clientId: string, by: { phone: string | null; email: string | null }): Promise<{ id: string; opted_out_at: string | null } | null>;
  insertEvent(row: EventRow): Promise<{ ok: true; id: string } | { ok: false; duplicate: true } | { ok: false; duplicate?: false; error: string }>;
  touch(endpointId: string, iso: string): Promise<void>;
  applyToList(eventId: string): Promise<void>; // coloca o aviso de cobrança na lista em aberto (parte 2a); não envia nada
};
export type Input = { endpointId: string; rawBody: string; signature: string | null; timestamp: string | null; now: Date };
export type Result = { status: number; body: Record<string, unknown>; headers?: Record<string, string> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const denied = (): Result => ({ status: 401, body: { ok: false, error: "não autorizado" } });
const REASON: Record<LinkCheck, string | null> = { sem_link: null, ok: null, sem_lista: "link sem domínio cadastrado: não poderá ser enviado", fora_da_lista: "link fora dos domínios cadastrados: não poderá ser enviado" };

export async function receiveEvent(store: Store, input: Input): Promise<Result> {
  if (!UUID.test(input.endpointId)) return denied();
  if (Buffer.byteLength(input.rawBody, "utf8") > MAX_BODY) return { status: 413, body: { ok: false, error: "corpo grande demais" } };
  const endpoint = await store.endpoint(input.endpointId);
  if (!endpoint || endpoint.status !== "ativa") return denied();
  const key = await store.signingKey(endpoint);
  if (!key) return denied();
  if (!verifySignature(key, input.signature, input.timestamp, input.rawBody, Math.floor(input.now.getTime() / 1000)).ok) return denied();

  // Daqui para baixo quem chama é a integração autêntica: erro de formato vira mensagem clara para quem está integrando.
  let json: unknown;
  try { json = JSON.parse(input.rawBody); } catch { return { status: 400, body: { ok: false, error: "O corpo não é um JSON válido." } }; }
  const parsed = parseEvent(json);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: parsed.error } };
  const ev = parsed.event;

  const since = new Date(input.now.getTime() - 60_000).toISOString();
  if (overLimit(await store.recentCount(endpoint.id, since, endpoint.per_minute), endpoint.per_minute)) {
    return { status: 429, body: { ok: false, error: "limite de avisos por minuto atingido" }, headers: { "Retry-After": "30" } };
  }

  const link = linkCheck(ev.link, endpoint.link_domains);
  let status: EventRow["status"] = "registrado";
  let reason: string | null = REASON[link];
  let contactId: string | null = null;
  if (ev.test) reason = "aviso de teste";
  else {
    const contact = await store.findContact(endpoint.client_id, { phone: ev.contact.phone, email: ev.contact.email });
    if (!contact) { status = "contato_desconhecido"; reason = "número ou e-mail sem contato na empresa: nada será enviado"; }
    else if (contact.opted_out_at) { status = "contato_descadastrado"; reason = "o contato pediu para não receber mensagens: nada será enviado"; contactId = contact.id; }
    else contactId = contact.id;
  }
  const row: EventRow = {
    client_id: endpoint.client_id, endpoint_id: endpoint.id, external_id: ev.id, event_type: ev.type, is_test: ev.test, status, reason, contact_id: contactId, contact_phone_tail: ev.test ? null : phoneTail(ev.contact.phone),
    // Do contato guarda só o nome (o telefone e o e-mail não ficam no aviso); o resto dos dados entra como veio, já validado.
    payload: { contato: { nome: ev.contact.name }, dados: ev.data, ...(ev.link ? { link_host: ev.link.host } : {}) },
  };
  const saved = await store.insertEvent(row);
  if (!saved.ok) {
    if (saved.duplicate) return { status: 200, body: { ok: true, duplicado: true } }; // o mesmo aviso de novo: já tratado, sem registrar outra vez
    // Banco ainda sem a migration da parte 2a: o tipo novo é recusado pela restrição (23514). Resposta clara, sem 500.
    if (saved.error === "23514" && ev.type === "cobranca.paga") return { status: 400, body: { ok: false, error: "O tipo cobranca.paga ainda não está disponível." } };
    return { status: 500, body: { ok: false, error: "não foi possível registrar o aviso" } };
  }
  await store.touch(endpoint.id, input.now.toISOString());
  // Lista de cobrança: só aviso de verdade, de contato conhecido. Se falhar, o aviso já está registrado; o erro fica no log e o sistema do cliente não precisa reenviar.
  if (!ev.test && contactId && CHARGE_EVENT_TYPES.includes(ev.type)) {
    try { await store.applyToList(saved.id); } catch (e) { console.error("[integracoes] aviso registrado, mas não entrou na lista de cobrança", saved.id, (e as Error).message); }
  }
  return { status: 202, body: { ok: true, id: saved.id, situacao: status } };
}
