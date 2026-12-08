"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { evoClient, FAILURE_TEXT } from "@/lib/evo/api";
import { readEvoCreds } from "@/lib/evo/data";
import { budgetLeft, dayCapFor, EVO_LINK_DOMAIN, localNow } from "@/lib/evo/rules";
import { encrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Conector EVO (parte E-b). Quem pode: o dono e quem tem a permissão configuracoes (conferido aqui, a cada chamada). Grava com a conexão do servidor, porque a RLS deixa só LER.
// O DNS e o token entram por formulário, são cifrados na hora e nunca voltam para a tela, para a URL ou para o log.
const str = (f: FormData, k: string, max = 120) => String(f.get(k) ?? "").trim().slice(0, max);
type Ctx = { admin: ReturnType<typeof createAdminClient>; clientId: string; timezone: string; userId: string };

async function context(slug: string): Promise<Ctx | { error: string }> {
  const user = await createClient();
  const { data: auth } = await user.auth.getUser();
  if (!auth.user) return { error: "Entre na sua conta para continuar." };
  const { data: client } = await user.from("clients").select("id, timezone").eq("slug", slug.slice(0, 80)).maybeSingle();
  if (!client) return { error: "Empresa não encontrada ou sem acesso." };
  const { data: perms } = await user.rpc("my_perms", { target: client.id });
  const list = (perms as string[] | null) ?? [];
  if (!list.includes("*") && !list.includes("configuracoes")) return { error: "Você não tem permissão para mudar as integrações." };
  return { admin: createAdminClient(), clientId: client.id, timezone: (client.timezone as string | null) ?? "America/Sao_Paulo", userId: auth.user.id };
}
const back = (slug: string, message: string): never => { revalidatePath(`/c/${slug}/configuracoes/integracoes`); redirect(`/c/${slug}/configuracoes/integracoes?aviso=${encodeURIComponent(message)}`); };
const validDns = (s: string) => /^[A-Za-z0-9._-]{2,80}$/.test(s);
const validToken = (s: string) => s.length >= 16 && s.length <= 200 && !/\s/.test(s);
function link(raw: string): string | null | "invalido" {
  if (!raw) return null;
  try { const u = new URL(raw); return u.protocol === "https:" && !u.username && !u.password && raw.length <= 500 ? u.toString() : "invalido"; } catch { return "invalido"; }
}
async function saveCreds(c: Ctx, endpointId: string, dns: string, token: string) {
  const now = new Date().toISOString();
  const rows = [{ name: "evo_dns", value: dns }, { name: "evo_token", value: token }].map((r) => ({ client_id: c.clientId, owner_kind: "integration", owner_id: endpointId, name: r.name, value_enc: encrypt(r.value), updated_at: now }));
  return (await c.admin.from("secrets").upsert(rows, { onConflict: "client_id,owner_kind,owner_id,name" })).error;
}

// Liga o conector: cria a integração do tipo evo (com o domínio dos links do EVO), o conector e guarda o DNS e o token cifrados. Nada é lido do EVO aqui.
export async function createEvoConnector(form: FormData) {
  const slug = str(form, "slug", 80); const c = await context(slug);
  if ("error" in c) return back(slug, c.error);
  const dns = str(form, "dns", 80), token = String(form.get("token") ?? "").trim(), fallback = link(str(form, "fallback_link", 500));
  const start = str(form, "start_date", 10) || localNow(new Date(), c.timezone).day;
  if (!validDns(dns)) return back(slug, "Informe o DNS do EVO como aparece na tela do token (só letras, números, ponto, hífen e sublinhado).");
  if (!validToken(token)) return back(slug, "O token do EVO parece incompleto. Copie de novo da tela do EVO.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return back(slug, "Data de início inválida.");
  if (fallback === "invalido") return back(slug, "O link de pagamento de reserva precisa ser um endereço https completo.");
  const { data: ep, error } = await c.admin.from("integration_endpoints").insert({ client_id: c.clientId, name: "EVO (W12)", kind: "evo", link_domains: [EVO_LINK_DOMAIN], created_by: c.userId }).select("id").single();
  if (error || !ep) return back(slug, error?.code === "42703" || error?.code === "42P01" ? "O conector EVO ainda não está disponível neste ambiente." : "Não foi possível criar a integração do EVO.");
  const undo = async () => { await c.admin.from("secrets").delete().eq("client_id", c.clientId).eq("owner_kind", "integration").eq("owner_id", ep.id); await c.admin.from("integration_endpoints").delete().eq("id", ep.id); };
  if (await saveCreds(c, ep.id, dns, token)) { await undo(); return back(slug, "Não foi possível guardar o DNS e o token."); }
  const { error: e2 } = await c.admin.from("evo_connectors").insert({ client_id: c.clientId, endpoint_id: ep.id, start_date: start, fallback_link: fallback, created_by: c.userId });
  if (e2) { await undo(); return back(slug, "Não foi possível ligar o conector do EVO."); }
  back(slug, "Conector do EVO ligado. A primeira leitura acontece no próximo dia às 4h (ou use “Testar conexão”). Nenhuma mensagem é enviada.");
}

async function connector(c: Ctx, id: string) {
  const { data } = await c.admin.from("evo_connectors").select("id, endpoint_id, req_day_date, req_day, req_month, req_month_count, mirror_loaded").eq("id", id).eq("client_id", c.clientId).maybeSingle();
  return data;
}

// Troca o DNS e o token (por exemplo, quando o token do EVO vence ou é recusado). Não religa sozinho.
export async function saveEvoToken(form: FormData) {
  const slug = str(form, "slug", 80); const c = await context(slug);
  if ("error" in c) return back(slug, c.error);
  const conn = await connector(c, str(form, "id", 40));
  if (!conn) return back(slug, "Conector não encontrado.");
  const dns = str(form, "dns", 80), token = String(form.get("token") ?? "").trim();
  if (!validDns(dns) || !validToken(token)) return back(slug, "Informe o DNS e o token como aparecem na tela do EVO.");
  back(slug, (await saveCreds(c, conn.endpoint_id as string, dns, token)) ? "Não foi possível guardar o DNS e o token." : "DNS e token do EVO trocados.");
}

// Religa um conector desligado (E10: só pelo botão). Zera as tentativas do dia; os contadores de requisições continuam.
export async function reenableEvo(form: FormData) {
  const slug = str(form, "slug", 80); const c = await context(slug);
  if ("error" in c) return back(slug, c.error);
  const { error } = await c.admin.from("evo_connectors").update({ status: "ativo", off_reason: null, last_error: null, attempts: 0, last_attempt_at: null }).eq("id", str(form, "id", 40)).eq("client_id", c.clientId);
  back(slug, error ? "Não foi possível religar o conector." : "Conector do EVO religado. A próxima leitura acontece no horário de sempre.");
}

// Testa o DNS e o token com UMA consulta (1 dívida), contando no teto da Naya. Não grava aviso nem mostra dado de aluno: só diz se o EVO respondeu.
export async function testEvoConnection(form: FormData) {
  const slug = str(form, "slug", 80); const c = await context(slug);
  if ("error" in c) return back(slug, c.error);
  const conn = await connector(c, str(form, "id", 40));
  if (!conn) return back(slug, "Conector não encontrado.");
  const creds = await readEvoCreds(c.admin, c.clientId, conn.endpoint_id as string);
  if (!creds) return back(slug, "O DNS ou o token não podem ser lidos. Salve de novo.");
  const now = new Date(), t = localNow(now, c.timezone);
  let left = budgetLeft(conn as never, now, c.timezone, dayCapFor(!!conn.mirror_loaded)), used = 0;
  const r = await evoClient(creds, { take: () => (left > 0 ? (left--, used++, true) : false) })("/api/v1/receivables/debtors", { debtStatus: 1, take: 1 });
  if (used) {
    const sameDay = conn.req_day_date === t.day, sameMonth = conn.req_month === t.month;
    await c.admin.from("evo_connectors").update({ req_day_date: t.day, req_day: (sameDay ? (conn.req_day as number) : 0) + used, req_month: t.month, req_month_count: (sameMonth ? (conn.req_month_count as number) : 0) + used }).eq("id", conn.id);
  }
  back(slug, r.ok ? "O EVO respondeu: DNS e token funcionando." : FAILURE_TEXT[r.kind]);
}
