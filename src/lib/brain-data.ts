import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { SECTIONS } from "@/lib/brain";
import { createClient } from "@/lib/supabase/server";

// Cérebro da IA no servidor (como no Motriz): junta questionário, perguntas aprovadas, documentos e o catálogo.

export type BrainAnswer = { id: string; key: string; answer: string; updated_at: string };
export type BrainFaq = { id: string; question: string; answer: string; approved: boolean; source: string; updated_at: string };
export type BrainDoc = { id: string; name: string; kind: string; content: string | null; status: string; error: string | null; active: boolean; source_url: string | null; path: string | null; size_bytes: number | null; uploaded_by_name: string | null; created_at: string };
export type BrainLog = { id: number; item_id: string | null; action: string; detail: string | null; by_name: string | null; created_at: string };
type Offering = { name: string; kind: string; description: string | null; duration_min: number | null; price: number | null; promo_price: number | null; promo_until: string | null };

// "db": acesso já restrito à empresa (conector MCP); sem ele, a sessão de quem está logado.
export async function loadBrain(clientId: string, db?: Awaited<ReturnType<typeof createClient>>) {
  const supabase = db ?? await createClient();
  const [{ data: items }, { data: docs }, { data: offerings }, { data: pros }, { data: log }, { data: pending }] = await Promise.all([
    supabase.from("brain_items").select("id, key, layer, question, answer, approved, source, updated_at").eq("client_id", clientId).order("created_at"),
    supabase.from("brain_documents").select("id, name, kind, content, status, error, active, source_url, path, size_bytes, uploaded_by_name, created_at").eq("client_id", clientId).order("created_at"),
    supabase.from("offerings").select("name, kind, description, duration_min, price, promo_price, promo_until").eq("client_id", clientId).eq("active", true).order("sort"),
    supabase.from("professionals").select("name, role").eq("client_id", clientId).eq("active", true).order("name"),
    supabase.from("brain_history").select("id, item_id, action, detail, by_name, created_at").eq("client_id", clientId).order("created_at", { ascending: false }).limit(12),
    supabase.from("brain_pending").select("id, kind, origin, question, suggested_answer, created_at").eq("client_id", clientId).eq("status", "aberta").order("created_at", { ascending: false }),
  ]);
  const answers = new Map<string, BrainAnswer>();
  const faqs: BrainFaq[] = [];
  for (const i of items ?? []) {
    if (i.layer === "faq") faqs.push({ id: i.id, question: i.question ?? "", answer: i.answer, approved: i.approved, source: i.source, updated_at: i.updated_at });
    else if (i.key) answers.set(i.key, { id: i.id, key: i.key, answer: i.answer, updated_at: i.updated_at });
  }
  return {
    answers, faqs, documents: (docs ?? []) as BrainDoc[], offerings: (offerings ?? []) as Offering[], professionals: pros ?? [],
    log: (log ?? []) as BrainLog[], pending: pending ?? [],
  };
}
export type Brain = Awaited<ReturnType<typeof loadBrain>>;

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Trechos que a Naya consulta para responder: questionário, perguntas aprovadas, serviços e documentos ativos.
export function knowledgeChunks(b: Brain) {
  const chunks: { title: string; text: string }[] = [];
  for (const s of SECTIONS) for (const q of s.questions) {
    const a = b.answers.get(q.key)?.answer?.trim();
    if (a) chunks.push({ title: `${s.title} · ${q.label}`, text: a });
  }
  for (const f of b.faqs.filter((x) => x.approved)) chunks.push({ title: `Pergunta: ${f.question}`, text: f.answer });
  if (b.offerings.length) {
    chunks.push({
      title: "Serviços e preços (do catálogo)",
      text: b.offerings.map((o) => {
        const promo = o.promo_price !== null && o.price !== null ? `de ${brl(Number(o.price))} por ${brl(Number(o.promo_price))}${o.promo_until ? ` até ${o.promo_until.split("-").reverse().join("/")}` : ""}` : null;
        const price = promo ?? (o.price !== null ? (Number(o.price) === 0 ? "gratuito" : brl(Number(o.price))) : "preço sob consulta");
        return `- ${o.name}: ${price}${o.duration_min ? ` (${o.duration_min} min)` : ""}${o.description ? `. ${o.description}` : ""}`;
      }).join("\n"),
    });
  }
  if (b.professionals.length) chunks.push({ title: "Equipe", text: b.professionals.map((p) => `- ${p.name}${p.role ? ` (${p.role})` : ""}`).join("\n") });
  for (const d of b.documents.filter((x) => x.active && x.status === "pronto" && x.content)) chunks.push({ title: `Documento: ${d.name}`, text: d.content!.slice(0, 20000) });
  return chunks;
}

export async function extractText(bytes: ArrayBuffer, name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await pdfText(pdf, { mergePages: true });
    return clean(Array.isArray(text) ? text.join("\n") : text);
  }
  if (lower.endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return clean(value);
  }
  return clean(new TextDecoder("utf-8").decode(bytes));
}

const clean = (s: string) => s.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

// Só endereços públicos (bloqueia rede interna e IPs diretos).
async function publicUrl(raw: string): Promise<URL | string> {
  let url: URL;
  try { url = new URL(raw.trim().startsWith("http") ? raw.trim() : `https://${raw.trim()}`); } catch { return "Endereço inválido."; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "Use um endereço http(s) comum.";
  const host = url.hostname;
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || isIP(host)) return "Use o endereço público do site (com domínio).";
  try {
    const addrs = await lookup(host, { all: true });
    const priv = (a: string) => /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(a);
    if (!addrs.length || addrs.some((a) => priv(a.address))) return "Esse endereço não é público.";
  } catch {
    return "Não encontrei esse site.";
  }
  return url;
}

// Texto de uma página do site da empresa (segue até 3 redirecionamentos, conferindo cada um).
export async function fetchSiteText(raw: string): Promise<{ title: string; text: string } | { error: string }> {
  let target = await publicUrl(raw);
  try {
    for (let hop = 0; hop < 4; hop++) {
      if (typeof target === "string") return { error: target };
      const res = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(10000), headers: { "User-Agent": "NayaBot/1.0 (+https://naya-liard.vercel.app)" } });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        target = await publicUrl(new URL(res.headers.get("location")!, target).toString());
        continue;
      }
      if (!res.ok) return { error: `O site respondeu com erro ${res.status}.` };
      const type = res.headers.get("content-type") ?? "";
      if (!type.includes("text/html") && !type.includes("text/plain")) return { error: "Esse endereço não é uma página de texto." };
      const html = (await res.text()).slice(0, 2_000_000);
      const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || target.hostname;
      const text = clean(
        html
          .replace(/<(script|style|noscript|svg|nav|footer)[\s\S]*?<\/\1>/gi, " ")
          .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section)>/gi, "\n")
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">"),
      );
      return { title: title.slice(0, 150), text };
    }
    return { error: "O site redirecionou vezes demais." };
  } catch {
    return { error: "Não consegui abrir o site (tempo esgotado)." };
  }
}

