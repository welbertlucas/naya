import "server-only";
import {
  classify, compareContact, decide, fillEmptyPatch, last8, normalizeInput, pickPrimary, emailLocal,
  type Candidate, type Classe, type ContactInput, type Decision, type DecideOptions, type Match, type Origin,
} from "@/lib/contact-match-rules";
import { hasRealName, withTags } from "@/lib/lead-rules";

// RESOLUÇÃO DE CONTATO — o único lugar do sistema que cria contatos ou liga uma pessoa a um cadastro existente.
//   origem → normalização → busca de correspondências → classificação (forte / possível / novo) → decisão → reutilizar / criar / pedir confirmação → auditoria
// Todos os pontos (canais, IA, site, agendamento, indicação, atendente, importação) chamam esta função; um teste garante que ninguém grave em
// `contacts` por outro caminho. O banco continua com os índices únicos (telefone, e-mail, CPF) como última barreira.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };

export type Resolution = {
  decision: Decision; classe: Classe; matches: Match[];
  contact: { id: string; isNew: boolean; identityAttached: boolean } | null; // preenchido quando reutilizou ou criou
  others: Candidate[];                                                        // outros cadastros com correspondência forte (candidatos a fusão, nunca fundidos aqui)
};
export type ResolveOptions = DecideOptions & { origin: Origin; actorName?: string | null; dryRun?: boolean; pool?: ContactPool };

// Índice em memória dos contatos da empresa, para operações em lote (importação de planilha): evita milhares de consultas e enxerga as repetições
// dentro da própria planilha (cada contato criado entra no índice).
export class ContactPool {
  private all = new Map<string, Candidate>();
  private idx = new Map<string, Set<string>>();
  constructor(rows: Candidate[] = []) { rows.forEach((r) => this.add(r)); }
  private key(k: string, v: string | null | undefined) { return v ? `${k}:${v}` : null; }
  private keysOf(c: { phone: string | null; email: string | null; cpf: string | null; name: string | null }, n?: ReturnType<typeof normalizeInput>) {
    const ks = [this.key("p", c.phone), this.key("e", c.email?.toLowerCase()), this.key("c", c.cpf), this.key("l", last8(c.phone)), this.key("m", emailLocal(c.email?.toLowerCase() ?? null) ? c.email!.split("@")[0].toLowerCase() : null)];
    for (const t of nameTokens(c.name)) ks.push(this.key("n", t));
    void n;
    return ks.filter((k): k is string => !!k);
  }
  add(c: Candidate) {
    this.all.set(c.id, c);
    for (const k of this.keysOf(c)) { (this.idx.get(k) ?? this.idx.set(k, new Set()).get(k)!).add(c.id); }
  }
  lookup(n: ReturnType<typeof normalizeInput>): Candidate[] {
    const ids = new Set<string>();
    for (const k of this.keysOf({ phone: n.phone, email: n.email, cpf: n.cpf, name: n.name })) this.idx.get(k)?.forEach((id) => ids.add(id));
    return [...ids].map((id) => this.all.get(id)!);
  }
  get size() { return this.all.size; }
}
const nameTokens = (name: string | null) => [...new Set((name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3))].sort((a, b) => b.length - a.length).slice(0, 2);

// Carrega os contatos da empresa (campos mínimos) para um lote.
export async function loadContactPool(db: Db, clientId: string, limit = 50000): Promise<ContactPool> {
  const pool = new ContactPool();
  for (let from = 0; from < limit; from += 1000) {
    const { data } = await db.from("contacts").select(COLS).eq("client_id", clientId).is("merged_into", null).order("id").range(from, from + 999);
    for (const r of (data as Candidate[] | null) ?? []) pool.add({ ...r, tags: r.tags ?? [] });
    if (!data || data.length < 1000) break;
  }
  return pool;
}

const COLS = "id, name, phone, email, cpf, birthday, needs_review, tags, consent_at";
const likeSafe = (s: string) => s.replace(/[%_,()]/g, "");

async function findMatches(db: Db, clientId: string, input: ContactInput, n: ReturnType<typeof normalizeInput>, pool?: ContactPool): Promise<Match[]> {
  if (pool) {
    return pool.lookup(n).map((c) => compareContact(input, n, c)).filter((m): m is Match => !!m).sort((a, b) => (a.strength === b.strength ? b.score - a.score : a.strength === "forte" ? -1 : 1));
  }
  const found = new Map<string, Candidate>();
  const add = (rows: unknown, hit?: Candidate["identityHit"]) => {
    for (const r of (rows as Candidate[] | null) ?? []) {
      const prev = found.get(r.id);
      found.set(r.id, { ...r, tags: r.tags ?? [], identityHit: hit ?? prev?.identityHit });
    }
  };
  const base = () => db.from("contacts").select(COLS).eq("client_id", clientId).is("merged_into", null);
  const byIdentity = async (kind: string, id: string, hit: "canal" | "externo") => {
    const { data: ident } = await db.from("contact_identities").select("contact_id").eq("client_id", clientId).eq("channel_kind", kind).eq("external_id", id).maybeSingle();
    if (ident) add((await base().eq("id", ident.contact_id)).data, hit);
  };
  const jobs: PromiseLike<unknown>[] = [];
  if (n.phone) jobs.push(base().eq("phone", n.phone).limit(5).then((r: { data: unknown }) => add(r.data)));
  if (n.email) jobs.push(base().ilike("email", likeSafe(n.email)).limit(5).then((r: { data: unknown }) => add(r.data)));
  if (n.cpf) jobs.push(base().eq("cpf", n.cpf).limit(5).then((r: { data: unknown }) => add(r.data)));
  if (input.channel) jobs.push(byIdentity(input.channel.kind, input.channel.id, "canal"));
  if (input.external) jobs.push(byIdentity(`ext:${input.external.source}`, input.external.id, "externo"));
  // sinais parciais (só para "possível duplicidade")
  const l8 = last8(n.phone);
  if (l8) jobs.push(base().ilike("phone", `%${l8}`).limit(10).then((r: { data: unknown }) => add(r.data)));
  if (n.email && emailLocal(n.email)) jobs.push(base().ilike("email", `${likeSafe(n.email.split("@")[0])}@%`).limit(10).then((r: { data: unknown }) => add(r.data)));
  if (hasRealName(n.name)) {
    const toks = [...new Set(n.name!.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3))].sort((a, b) => b.length - a.length).slice(0, 2);
    if (toks.length) jobs.push(base().or(toks.map((t) => `name.ilike.%${t}%`).join(",")).limit(40).then((r: { data: unknown }) => add(r.data)));
  }
  await Promise.all(jobs);
  return [...found.values()].map((c) => compareContact(input, n, c)).filter((m): m is Match => !!m).sort((a, b) => (a.strength === b.strength ? b.score - a.score : a.strength === "forte" ? -1 : 1));
}

const ACTION: Record<Decision, string> = { reutilizar: "reutilizado", criar: "criado", criar_para_revisar: "criado_para_revisar", bloquear: "bloqueado", confirmar: "confirmar", ignorar: "ignorado" };

export async function resolveContact(db: Db, clientId: string, input: ContactInput, o: ResolveOptions): Promise<Resolution> {
  const n = normalizeInput(input);
  const matches = await findMatches(db, clientId, input, n, o.pool);
  const strong = matches.filter((m) => m.strength === "forte");
  const classe = classify(matches);
  const decision = decide(o.origin, classe, o);
  const primary = strong.length ? pickPrimary(strong) : null;
  const others = strong.filter((m) => m !== primary).map((m) => m.candidate);
  if (o.dryRun) return { decision, classe, matches, contact: null, others };

  const log = async (contactId: string | null, action: string) => {
    // Auditoria nunca trava o atendimento.
    await db.from("contact_resolution_log").insert({
      client_id: clientId, origin: o.origin, action, classe, contact_id: contactId, matched_ids: matches.map((m) => m.candidate.id),
      reasons: matches.map((m) => ({ id: m.candidate.id, forca: m.strength, motivos: m.reasons, conflito: m.conflict })), actor_name: o.actorName ?? null,
    });
  };
  const attachIdentity = async (contactId: string, existing: Candidate | null) => {
    let attached = false;
    const idents: [string, string, "canal" | "externo"][] = [];
    if (input.channel) idents.push([input.channel.kind, input.channel.id, "canal"]);
    if (input.external) idents.push([`ext:${input.external.source}`, input.external.id, "externo"]);
    for (const [kind, id, hit] of idents) {
      if (!kind || !id || existing?.identityHit === hit) continue;
      const { error } = await db.from("contact_identities").insert({ client_id: clientId, contact_id: contactId, channel_kind: kind, external_id: id });
      if (!error) attached = true;
      else if (error.code === "23505" && !existing) return null; // outra mensagem criou esta identidade ao mesmo tempo: quem chamou refaz a busca
    }
    return attached;
  };

  if (decision === "bloquear" || decision === "confirmar" || decision === "ignorar") {
    await log(primary?.candidate.id ?? null, ACTION[decision]);
    return { decision, classe, matches, contact: null, others };
  }

  if (decision === "reutilizar" && primary) {
    const existing = primary.candidate;
    const { __tags, ...patch } = fillEmptyPatch(existing, n, { tags: input.tags });
    const update: Record<string, unknown> = { ...patch };
    if (Array.isArray(__tags)) { const merged = withTags(existing.tags ?? [], __tags as string[]); if (merged) update.tags = merged; }
    // F61: o aceite vem de quem escreveu ou se cadastrou (canal, agendamento, indicação). Cadastro já existente (ex.: feito à mão pela equipe)
    // ganha o aceite na primeira vez que a pessoa mesma fala com a empresa; um aceite já gravado nunca é trocado.
    if (input.consent && existing.consent_at === null) { update.consent_at = new Date().toISOString(); update.consent_channel = input.consent.channel; }
    if (others.length || primary.conflict) update.needs_review = true; // dois cadastros com a mesma pessoa (ou dados que não combinam): a equipe confere
    for (let attempt = 0; attempt < 4 && Object.keys(update).length; attempt++) {
      const { error } = await db.from("contacts").update(update).eq("id", existing.id).eq("client_id", clientId);
      if (!error) break;
      if (error.code !== "23505") break;
      for (const k of ["phone", "email", "cpf"]) if (k in update) { delete update[k]; break; } // outro cadastro já tem esse dado: não troca, segue sem ele
    }
    const identityAttached = (await attachIdentity(existing.id, existing)) === true;
    await log(existing.id, ACTION.reutilizar);
    return { decision, classe, matches, contact: { id: existing.id, isNew: false, identityAttached }, others };
  }

  // criar (ou criar para revisar)
  const row: Record<string, unknown> = {
    client_id: clientId, name: n.name, phone: n.phone, email: n.email, cpf: n.cpf, birthday: n.birthday, source: input.source ?? "outro",
    tags: input.tags ?? [], needs_review: decision === "criar_para_revisar", ...(input.extra ?? {}),
    ...(input.consent ? { consent_at: new Date().toISOString(), consent_channel: input.consent.channel } : {}),
  };
  const { data: created, error } = await db.from("contacts").insert(row).select("id").maybeSingle();
  if (error || !created) {
    if (error?.code === "23505") { // outra pessoa/mensagem criou a mesma chave agora: refaz a busca e reaproveita
      const again = await findMatches(db, clientId, input, n, o.pool);
      const hit = again.filter((m) => m.strength === "forte");
      if (hit.length) return resolveContact(db, clientId, input, { ...o, origin: o.origin === "atendente" ? "atendente" : o.origin, onStrong: "reutilizar" });
    }
    throw new Error(error?.message ?? "não foi possível criar o contato");
  }
  o.pool?.add({ id: created.id, name: n.name, phone: n.phone, email: n.email, cpf: n.cpf, birthday: n.birthday, needs_review: decision === "criar_para_revisar", tags: input.tags ?? [] });
  const attached = await attachIdentity(created.id, null);
  if (attached === null) { // perdeu a corrida da identidade: desfaz o contato novo e usa o que já existe
    await db.from("contacts").delete().eq("id", created.id).eq("client_id", clientId);
    return resolveContact(db, clientId, input, { ...o, onStrong: "reutilizar" });
  }
  await log(created.id, decision === "criar" && classe === "possivel" ? "criado_confirmado" : ACTION[decision]);
  return { decision, classe, matches, contact: { id: created.id, isNew: true, identityAttached: attached === true }, others };
}
