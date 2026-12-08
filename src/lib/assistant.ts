import "server-only";
import { clean, contactName, parseIntent } from "@/lib/assistant-parse";
import { searchKnowledge } from "@/lib/brain";
import { knowledgeChunks, loadBrain } from "@/lib/brain-data";
import { panelSummary, waitingReply } from "@/lib/metrics";
import { dayStart } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";
import { MODULE_OFF_MESSAGE } from "@/lib/module-access";
import { DASHBOARD_PERMS } from "@/lib/read-access";
import { plural } from "@/lib/format";

// Executa o pedido da barra "Peça para a Naya" com os dados do sistema (sem IA, sem custo),
// sempre com as permissões de quem pediu (as regras de acesso do banco valem aqui também).

export type AssistantResult = { answer: string; actions: string[]; link?: { href: string; label: string } };
const TZ = "America/Sao_Paulo";
const time = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
const dayLabel = (d: string) => new Date(`${d}T12:00:00-03:00`).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", timeZone: TZ });
const spIso = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00-03:00`).toISOString();
const nextDay = (day: string) => new Date(Date.parse(`${day}T12:00:00-03:00`) + 86400000).toLocaleDateString("sv-SE", { timeZone: TZ });
const LABEL: Record<string, string> = { agenda: "Agenda", conversas: "Conversas", radar: "Radar", contatos: "Contatos", nps: "Satisfação", cerebro: "Cérebro da IA", campanhas: "Marketing Digital", relatorios: "Relatórios", configuracoes: "Configurações", atendimento: "Dashboard" };

type Supabase = Awaited<ReturnType<typeof createClient>>;
export type Ctx = { supabase: Supabase; client: { id: string; slug: string; name: string } };
export const todaySP = () => new Date().toLocaleDateString("sv-SE", { timeZone: TZ });

// Consultas usadas tanto pelos pedidos reconhecidos (sem IA) quanto pelas ferramentas da IA.
export async function agendaOf({ supabase, client }: Ctx, day: string): Promise<AssistantResult> {
  const base = `/c/${client.slug}`;
  const intent = { day };
  {
    const { data } = await supabase.from("appointments")
      .select("starts_at, status, contacts:contacts!appointments_contact_id_fkey(name), offerings:offerings!appointments_offering_id_fkey(name), professionals:professionals!appointments_professional_id_fkey(name)")
      .eq("client_id", client.id).neq("status", "cancelado").gte("starts_at", spIso(intent.day, "00:00")).lt("starts_at", spIso(nextDay(intent.day), "00:00")).order("starts_at");
    const rows = (data ?? []) as unknown as { starts_at: string; status: string; contacts: { name: string | null } | null; offerings: { name: string } | null; professionals: { name: string } | null }[];
    if (!rows.length) return { answer: `Nada marcado para ${dayLabel(intent.day)}.`, actions: [], link: { href: `${base}/agenda?dia=${intent.day}&visao=dia`, label: "Abrir a agenda do dia" } };
    return {
      answer: `${dayLabel(intent.day)}: ${rows.length} ${plural(rows.length, "horário", "horários")}\n` + rows.map((r) => `• ${time(r.starts_at)} ${r.contacts?.name ?? "Sem nome"} · ${r.offerings?.name ?? "Atendimento"}${r.professionals ? ` com ${r.professionals.name}` : ""}${r.status === "confirmado" ? " ✓" : ""}`).join("\n"),
      actions: [], link: { href: `${base}/agenda?dia=${intent.day}&visao=dia`, label: "Abrir a agenda do dia" },
    };
  }

}

export async function freeAt({ supabase, client }: Ctx, day: string, hhmm: string | null): Promise<AssistantResult> {
  const intent = { day, time: hhmm };
  {
    const start = intent.time ? spIso(intent.day, intent.time) : spIso(intent.day, "00:00");
    const end = intent.time ? new Date(Date.parse(start) + 3600000).toISOString() : spIso(nextDay(intent.day), "00:00");
    const { data } = await supabase.rpc("free_professionals", { target: client.id, period_start: start, period_end: end });
    const names = ((data ?? []) as { name: string }[]).map((p) => p.name);
    const when = `${dayLabel(intent.day)}${intent.time ? ` às ${intent.time}` : ""}`;
    return { answer: names.length ? `Livres ${when}: ${names.join(", ")}.` : `Ninguém livre ${when}.`, actions: [] };
  }

}

export async function waiting({ supabase, client }: Ctx): Promise<AssistantResult> {
  const base = `/c/${client.slug}`;
  {
    const w = await waitingReply(client.id, supabase);
    return { answer: w.length ? `${w.length} ${plural(w.length, "pessoa", "pessoas")} esperando a equipe:\n` + w.map((x) => `• ${x.contact_name}${x.last_text ? `: “${x.last_text.slice(0, 80)}”` : ""}`).join("\n") : "Ninguém esperando resposta agora. 🎉", actions: [], link: w.length ? { href: `${base}/conversas?status=espera`, label: "Responder agora" } : undefined };
  }

}

export async function noShows({ supabase, client }: Ctx): Promise<AssistantResult> {
  const base = `/c/${client.slug}`;
  {
    const { data } = await supabase.from("appointments").select("starts_at, contacts:contacts!appointments_contact_id_fkey(name)").eq("client_id", client.id).eq("status", "faltou").gte("starts_at", dayStart(new Date(), -6).toISOString()).order("starts_at", { ascending: false });
    const rows = (data ?? []) as unknown as { starts_at: string; contacts: { name: string | null } | null }[];
    return { answer: rows.length ? `Faltas nos últimos 7 dias:\n` + rows.map((r) => `• ${r.contacts?.name ?? "Sem nome"} (${new Date(r.starts_at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ })})`).join("\n") : "Ninguém faltou nos últimos 7 dias.", actions: [], link: { href: `${base}/radar?lista=faltaram`, label: "Ver no Radar" } };
  }

}

export async function birthdays({ supabase, client }: Ctx): Promise<AssistantResult> {
  const base = `/c/${client.slug}`;
  {
    const { data } = await supabase.from("contact_crm").select("name, days_to_birthday").eq("client_id", client.id).gte("days_to_birthday", 0).lte("days_to_birthday", 7).order("days_to_birthday");
    const rows = (data ?? []) as { name: string | null; days_to_birthday: number }[];
    return { answer: rows.length ? "Aniversários nos próximos 7 dias:\n" + rows.map((r) => `• ${r.name ?? "Sem nome"}: ${r.days_to_birthday === 0 ? "hoje 🎉" : `em ${r.days_to_birthday} ${plural(r.days_to_birthday, "dia", "dias")}`}`).join("\n") : "Nenhum aniversário nos próximos 7 dias.", actions: [], link: { href: `${base}/radar?lista=aniversarios`, label: "Ver no Radar" } };
  }

}

export async function summary({ supabase, client }: Ctx, period: "hoje" | "7d" | "30d"): Promise<AssistantResult> {
  const base = `/c/${client.slug}`;
  const intent = { period };
  {
    const from = intent.period === "hoje" ? dayStart(new Date()) : dayStart(new Date(), intent.period === "7d" ? -6 : -29);
    const s = await panelSummary(client.id, from.toISOString(), dayStart(new Date(), 1).toISOString(), supabase);
    const label = intent.period === "hoje" ? "Hoje" : intent.period === "7d" ? "Últimos 7 dias" : "Últimos 30 dias";
    return {
      answer: `${label} no ${client.name}:\n• ${s.conversations} ${plural(s.conversations, "conversa", "conversas")}, ${s.ai_only_rate === null ? "—" : `${Math.round(s.ai_only_rate * 100)}%`} resolvidas só pela IA\n• ${s.booked} ${plural(s.booked, "agendamento marcado", "agendamentos marcados")}, ${s.attended} ${plural(s.attended, "atendido", "atendidos")}, ${s.no_show} ${plural(s.no_show, "falta", "faltas")}\n• ${s.new_contacts} ${plural(s.new_contacts, "contato novo", "contatos novos")}${s.nps === null ? "" : `\n• NPS ${s.nps}`}`,
      actions: [], link: { href: `${base}?periodo=${intent.period === "hoje" ? "hoje" : intent.period}`, label: "Abrir o Dashboard" },
    };
  }

}

export const NO_ACCESS_MESSAGE = "O seu perfil não tem acesso à agenda. Peça a quem administra a empresa para ajustar as suas permissões.";

// Permissão da área que cada pedido toca. "agenda" também é módulo comercial (o aviso do módulo desligado vem antes).
const intentPerm = (intent: ReturnType<typeof parseIntent>): string | null =>
  intent.kind === "agenda" || intent.kind === "livres" || intent.kind === "faltas" || intent.kind === "agendar" || intent.kind === "desmarcar" || (intent.kind === "abrir" && intent.target === "agenda")
    ? "agenda" : null;

// F58: os outros pedidos que mostram dados também exigem a permissão da área (qualquer uma da lista), como as telas:
// quem espera resposta = Conversas; aniversários = Contatos; resumo = o mesmo acesso que mostra o Dashboard.
const READ_PERMS: Partial<Record<ReturnType<typeof parseIntent>["kind"], { perms: readonly string[]; area: string }>> = {
  espera: { perms: ["conversas"], area: "Conversas" },
  aniversarios: { perms: ["clientes"], area: "Contatos" },
  resumo: { perms: DASHBOARD_PERMS, area: "Dashboard" },
};
export const noAccessTo = (area: string) => `O seu perfil não tem acesso a ${area}. Peça a quem administra a empresa para ajustar as suas permissões.`;
const anyOf = (perms: string[], list: readonly string[]) => perms.includes("*") || list.some((p) => perms.includes(p));

// Pedido escrito na barra, reconhecido por palavras (sem IA, sem custo). "understood: false" quando não entendeu.
// "blocked": permissões que um módulo comercial desligado tirou da empresa (hoje, só "agenda"). Os pedidos dessa área não são atendidos.
// "perms": permissões de quem pediu (myPerms, já sem as dos módulos desligados). Sem a lista, a Agenda é conferida no banco (has_perm).
export async function runCommand(client: Ctx["client"], command: string, blocked: string[] = [], perms?: string[]): Promise<AssistantResult & { understood?: boolean }> {
  const ctx: Ctx = { supabase: await createClient(), client };
  const { supabase } = ctx;
  const today = todaySP();
  const intent = parseIntent(command, today);
  const base = `/c/${client.slug}`;
  const ok = (r: AssistantResult) => ({ ...r, understood: true });
  if (blocked.length && intentPerm(intent) && blocked.includes(intentPerm(intent)!)) return ok({ answer: MODULE_OFF_MESSAGE, actions: [] });
  // Pedido da Agenda sem a permissão "agenda": o banco já não devolve as linhas (M3), então responder "nada marcado" enganaria. Quem tem a permissão (ou é da equipe Naya) segue como antes.
  const needed = intentPerm(intent);
  if (needed) {
    const allowed = perms ? anyOf(perms, [needed]) : (await supabase.rpc("has_perm", { target: client.id, perm: needed })).data;
    if (!allowed) return ok({ answer: NO_ACCESS_MESSAGE, actions: [] });
  }
  const read = READ_PERMS[intent.kind];
  if (read && perms && !anyOf(perms, read.perms)) return ok({ answer: noAccessTo(read.area), actions: [] });

  if (intent.kind === "abrir") return ok({ answer: `Abrindo ${LABEL[intent.target]}.`, actions: [], link: { href: `${base}/${intent.target}`, label: `Abrir ${LABEL[intent.target]}` } });
  if (intent.kind === "agenda") return ok(await agendaOf(ctx, intent.day));
  if (intent.kind === "livres") return ok(await freeAt(ctx, intent.day, intent.time));
  if (intent.kind === "espera") return ok(await waiting(ctx));
  if (intent.kind === "faltas") return ok(await noShows(ctx));
  if (intent.kind === "aniversarios") return ok(await birthdays(ctx));
  if (intent.kind === "resumo") return ok(await summary(ctx, intent.period));

  if (intent.kind === "relatorio") return { answer: "Escolha o período e as seções e clique em Gerar: o relatório fica no histórico.", actions: [], link: { href: `${base}/relatorios?modelo=${intent.model}`, label: "Abrir o gerador de relatórios" } };

  if (intent.kind === "agendar" || intent.kind === "desmarcar") {
    const name = contactName(command);
    if (!name) return { answer: "Diga o nome do cliente. Ex.: “agende a Carla terça às 15h com a Ana”.", actions: [] };
    const { data: found } = await supabase.from("contacts").select("id, name").eq("client_id", client.id).is("merged_into", null).ilike("name", `%${name.replace(/[%_,()]/g, "")}%`).limit(5);
    if (!found?.length) return { answer: `Não encontrei “${name}” nos contatos.`, actions: [] };
    if (found.length > 1) return { answer: `Encontrei mais de uma pessoa: ${found.map((f) => f.name).join(", ")}. Diga o nome completo.`, actions: [] };
    const contact = found[0];
    if (intent.kind === "desmarcar") {
      let q = supabase.from("appointments").select("id, starts_at").eq("client_id", client.id).eq("contact_id", contact.id).in("status", ["marcado", "confirmado"]).gt("starts_at", new Date().toISOString()).order("starts_at").limit(1);
      if (intent.day) q = q.gte("starts_at", spIso(intent.day, "00:00")).lt("starts_at", spIso(nextDay(intent.day), "00:00"));
      const { data: next } = await q.maybeSingle();
      if (!next) return { answer: `${contact.name} não tem horário marcado${intent.day ? ` em ${dayLabel(intent.day)}` : ""}.`, actions: [] };
      const { error } = await supabase.rpc("change_appointment", { target: next.id, new_status: "cancelado", reason: "Desmarcado pelo Peça para a Naya" });
      return error ? { answer: "Não consegui desmarcar (seu perfil pode não ter acesso à agenda).", actions: [] } : { answer: `Pronto: horário de ${contact.name} em ${dayLabel(next.starts_at.slice(0, 10))} às ${time(next.starts_at)} desmarcado.`, actions: ["Horário desmarcado"] };
    }
    if (!intent.day || !intent.time) return { answer: "Diga o dia e a hora. Ex.: “agende a Carla terça às 15h”.", actions: [] };
    const [{ data: pros }, { data: offers }] = await Promise.all([
      supabase.from("professionals").select("id, name").eq("client_id", client.id).eq("active", true),
      supabase.from("offerings").select("id, name, duration_min").eq("client_id", client.id).eq("active", true),
    ]);
    const t = clean(command);
    const pro = (pros ?? []).find((p) => new RegExp(`\\bcom (a |o )?${clean(p.name).split(" ")[0]}\\b`).test(t)) ?? null;
    const offer = (offers ?? []).find((o) => t.includes(clean(o.name))) ?? (offers ?? []).find((o) => clean(o.name).split(" ").some((w) => w.length > 4 && t.includes(w))) ?? null;
    const starts = spIso(intent.day, intent.time);
    const { error } = await supabase.from("appointments").insert({
      client_id: client.id, contact_id: contact.id, professional_id: pro?.id ?? null, offering_id: offer?.id ?? null,
      starts_at: starts, ends_at: new Date(Date.parse(starts) + (offer?.duration_min ?? 60) * 60000).toISOString(), source: "equipe",
    });
    if (error) return { answer: error.message.includes("exclusion") || error.code === "23P01" ? `Esse horário já está ocupado${pro ? ` com ${pro.name}` : ""}. Peça “quem está livre ${intent.day === today ? "hoje" : "nesse dia"}?”.` : "Não consegui agendar (seu perfil pode não ter acesso à agenda).", actions: [] };
    return { answer: `Agendado: ${contact.name}${offer ? ` · ${offer.name}` : ""} em ${dayLabel(intent.day)} às ${intent.time}${pro ? ` com ${pro.name}` : ""}.`, actions: ["Agendamento criado"], link: { href: `${base}/agenda?dia=${intent.day}&visao=dia`, label: "Ver na agenda" } };
  }

  // Pergunta livre (sem IA): o que a Naya responderia com o Cérebro. Com a IA ligada, quem responde é a IA.
  const found = searchKnowledge(knowledgeChunks(await loadBrain(client.id)), command, 1);
  return found.length
    ? { answer: `Pelo Cérebro, a Naya responderia com:\n${found.map((f) => `• ${f.title}: ${f.text.slice(0, 220)}`).join("\n")}`, actions: [], understood: false }
    : { understood: false, answer: "Não entendi o pedido. Tente: “agenda de amanhã”, “quem está livre sexta às 10h?”, “agende a Carla terça às 15h com a Ana”, “resumo da semana”, “quem está esperando resposta?”.", actions: [] };
}
