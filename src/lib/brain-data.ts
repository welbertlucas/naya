import "server-only";
import { SECTIONS } from "@/lib/brain";
import { TEMPLATES } from "@/lib/brain-templates";
import { describeSessions, type Session, STALE_NOTE } from "@/lib/class-schedule";
import { getPinned, resolvePublic } from "@/lib/safe-fetch";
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
  // Tom de voz, palavras proibidas e limites são instruções para a IA, não respostas: nunca vão ao cliente como resposta direta.
  const instructionIds: string[] = [];
  for (const i of items ?? []) {
    if (i.layer === "voice" || i.layer === "limit") instructionIds.push(i.id);
    if (i.layer === "faq") faqs.push({ id: i.id, question: i.question ?? "", answer: i.answer, approved: i.approved, source: i.source, updated_at: i.updated_at });
    else if (i.key) answers.set(i.key, { id: i.id, key: i.key, answer: i.answer, updated_at: i.updated_at });
  }
  return {
    answers, faqs, instructionIds, documents: (docs ?? []) as BrainDoc[], offerings: (offerings ?? []) as Offering[], professionals: pros ?? [],
    log: (log ?? []) as BrainLog[], pending: pending ?? [],
  };
}
export type Brain = Awaited<ReturnType<typeof loadBrain>>;

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Trechos que a Naya consulta para responder: questionário, perguntas aprovadas, serviços e documentos ativos.
// `hours`: horário de funcionamento do quadro por dia (dado estruturado). Com ele, o texto livre "horarios" só entra se não trouxer outro horário, para a Naya não ver dois horários diferentes.
export function knowledgeChunks(b: Brain, hours?: { text: string; updatedAt?: string | null }, modalities?: { name: string; what_is: string | null; purpose: string | null; benefits: string | null; care_note: string | null; audience?: string | null; sessions?: Session[] }[], grade?: { confirmedAt: string | null; stale: boolean }) {
  const chunks: { title: string; text: string }[] = [];
  const timesInText = (t: string) => /\b\d{1,2}\s?(h|:\d{2}|horas?)\b/i.test(t);
  if (hours?.text) {
    const when = hours.updatedAt ? `, atualizado em ${hours.updatedAt.slice(8, 10)}/${hours.updatedAt.slice(5, 7)}/${hours.updatedAt.slice(0, 4)}` : "";
    chunks.push({ title: `Horário de funcionamento (quadro oficial${when})`, text: `${hours.text}. Em caso de diferença com qualquer outro texto, vale este quadro.` });
  }
  if (modalities?.length) {
    chunks.push({
      title: "Modalidades oferecidas (cadastradas pela empresa)",
      text: modalities.map((m) => {
        const body = [m.what_is, m.purpose, m.benefits].filter((x): x is string => !!x?.trim()).map((x) => x.trim()).join(" ");
        return `- ${m.name}${m.audience?.trim() ? ` (${m.audience.trim()})` : ""}: ${body || "sem descrição cadastrada"}${m.care_note?.trim() ? ` CUIDADO ao falar desta modalidade: ${m.care_note.trim()} Não indique esta atividade a quem relata problema de saúde: sugira falar com a equipe.` : ""}`;
      }).join("\n"),
    });
  }
  const withSessions = (modalities ?? []).filter((m) => m.sessions?.length);
  if (withSessions.length) {
    const when = grade?.confirmedAt ? `confirmada em ${grade.confirmedAt.slice(8, 10)}/${grade.confirmedAt.slice(5, 7)}/${grade.confirmedAt.slice(0, 4)}` : "sem confirmação";
    chunks.push({
      title: `Grade de aulas (${when})`,
      text: `${withSessions.map((m) => `- ${m.name}: ${describeSessions(m.sessions ?? [])}`).join("\n")}\nUse só estes dias e horários para falar das aulas.${grade?.stale ? ` ${STALE_NOTE}` : " Se perguntarem de hoje ou de feriado, diga para confirmar na recepção."}`,
    });
  }
  const skipFreeHours = (key: string, a: string) => !!hours?.text && key === "horarios" && timesInText(a);
  for (const s of SECTIONS) for (const q of s.questions) {
    const a = b.answers.get(q.key)?.answer?.trim();
    if (a && !skipFreeHours(q.key, a)) chunks.push({ title: `${s.title} · ${q.label}`, text: a });
  }
  // Onboarding Inteligente: respostas das chaves dos modelos por segmento que não estão no questionário atual. Sem isto a Naya ignoraria uma resposta aprovada.
  // Quem só tem as 20 chaves de SECTIONS não muda em nada (não há resposta para essas chaves).
  const known = new Set(SECTIONS.flatMap((s) => s.questions.map((x) => x.key)));
  for (const t of TEMPLATES) for (const s of t.sections) for (const x of s.questions) {
    if (!x.key || known.has(x.key)) continue;
    known.add(x.key);
    const a = b.answers.get(x.key)?.answer?.trim();
    if (a && !skipFreeHours(x.key, a)) chunks.push({ title: `${s.title} · ${x.label}`, text: a });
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

// Texto de uma página do site da empresa (segue até 3 redirecionamentos, conferindo cada um). Cada salto resolve o DNS
// uma vez, confere todos os endereços e conecta só neles (safe-fetch.ts): sem DNS rebinding e sem rede interna.
export async function fetchSiteText(raw: string): Promise<{ title: string; text: string } | { error: string }> {
  let target = await resolvePublic(raw);
  try {
    for (let hop = 0; hop < 4; hop++) {
      if (typeof target === "string") return { error: target };
      const res = await getPinned(target.url, target.addrs, { timeoutMs: 10000, maxBytes: 2_000_000, headers: { "User-Agent": "NayaBot/1.0 (+https://www.naya.ia.br)" } });
      if (res.status >= 300 && res.status < 400 && res.location) {
        target = await resolvePublic(new URL(res.location, target.url).toString());
        continue;
      }
      if (res.status < 200 || res.status > 299) return { error: `O site respondeu com erro ${res.status}.` };
      const type = res.contentType;
      if (!type.includes("text/html") && !type.includes("text/plain")) return { error: "Esse endereço não é uma página de texto." };
      const html = res.body;
      const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || target.url.hostname;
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

