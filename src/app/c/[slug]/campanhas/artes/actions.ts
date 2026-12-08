"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { chat } from "@/lib/ai";
import { artPublicUrl } from "@/lib/art-sign";
import { type ArtDraft, writeArt } from "@/lib/art-text";
import { applyModelPick, parseModelPick, pickInstructions } from "@/lib/art-model-pick";
import { type ArtContent, cleanContent, DEFAULT_TEMPLATE, EMPTY_CONTENT, isTemplate, isVariable, officialModel, PLACEMENTS, type PlacementKey, type VariableKey } from "@/lib/arts";
import { getBrand } from "@/lib/brand-kit-data";
import { listRows, SMART_LISTS } from "@/lib/radar";
import { budgetNotice } from "@/lib/ai-budget";
import { aiRuntime } from "@/lib/reply-data";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

// Ações do Criador de artes (portado do Motriz). Permissão "campanhas"; o banco também confere.

const str = (form: FormData, key: string, max = 500) => String(form.get(key) ?? "").trim().slice(0, max);
async function context(slug: string) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug, name, segment").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "campanhas" });
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, client, allowed: allowed === true, who: (me as string | null) ?? "Equipe" };
}
function done(slug: string, path: string, message: string): never {
  revalidatePath(`/c/${slug}/campanhas`, "layout");
  redirect(`/c/${slug}/campanhas/${path}${path.includes("?") ? "&" : "?"}aviso=${encodeURIComponent(message)}`);
}
// Com a IA da empresa ligada (e dentro do teto de gasto), ela escolhe o modelo pronto e escreve os campos dele. Qualquer falha
// (sem IA, teto atingido, resposta fora do formato) devolve o texto de sempre, sem custo: criar a arte nunca depende da IA.
async function withAiModel(supabase: Awaited<ReturnType<typeof createClient>>, client: { id: string; name: string; segment: string | null }, prompt: string, base: ArtDraft): Promise<{ draft: ArtDraft; model: string | null }> {
  try {
    const ai = await aiRuntime(client.id, supabase);
    if (!ai.chain.length || !ai.underBudget) return { draft: base, model: null };
    const res = await chat({ clientId: client.id, chain: ai.chain, task: "copy", instructions: pickInstructions(client.name, client.segment), messages: [{ role: "user", content: prompt }] });
    const pick = res.ok ? parseModelPick(res.text, prompt) : null;
    return pick ? { draft: applyModelPick(base, pick), model: pick.model.name } : { draft: base, model: null };
  } catch {
    return { draft: base, model: null };
  }
}
const placementsOf = (form: FormData) => form.getAll("placements").map(String).filter((p): p is PlacementKey => p in PLACEMENTS);

export async function createArt(form: FormData) {
  const slug = str(form, "slug");
  const { supabase, client, allowed, who } = await context(slug);
  if (!allowed) done(slug, "artes", "O seu perfil não tem acesso às campanhas.");
  const prompt = str(form, "prompt", 1500);
  const placements = placementsOf(form);
  if (!prompt) done(slug, "artes", "Conte sobre o que é a arte.");
  if (!placements.length) done(slug, "artes", "Escolha onde a arte vai ser usada.");
  const { draft, model } = await withAiModel(supabase, client, prompt, writeArt(prompt, placements, await getBrand(client.id), client.name, str(form, "template")));
  const { data, error } = await supabase.from("content_arts").insert({
    client_id: client.id, title: draft.title, prompt, placements, template: draft.template, content: draft.content, captions: draft.captions,
    hashtags: draft.hashtags, made_by_ai: draft.madeByAI, created_by_name: who, updated_by_name: who,
  }).select("id").single();
  if (error || !data) done(slug, "artes", "Não foi possível criar a arte.");
  done(slug, `artes/${data.id}`, model ? `Arte criada a partir do seu pedido, no modelo “${model}” escolhido pela IA. Ajuste os textos e a foto como quiser.` : "Arte criada a partir do seu pedido. Ajuste os textos, o modelo e a foto como quiser.");
}

// Quem já tem a imagem pronta e não quer passar pelo texto: cria uma arte em branco e manda direto para o
// editor, onde dá para anexar a foto (o editor já sabe enviar imagem para a pasta da marca).
export async function createBlankArt(form: FormData) {
  const slug = str(form, "slug");
  const { supabase, client, allowed, who } = await context(slug);
  if (!allowed) done(slug, "artes", "O seu perfil não tem acesso às campanhas.");
  const chosen = placementsOf(form);
  const placements: PlacementKey[] = chosen.length ? chosen : ["whatsapp_campanha"];
  const { data, error } = await supabase.from("content_arts").insert({
    client_id: client.id, title: "Minha imagem", placements, template: DEFAULT_TEMPLATE, content: { ...EMPTY_CONTENT, photoShade: 0, showLogo: false, showContacts: false }, captions: {}, hashtags: [],
    made_by_ai: false, created_by_name: who, updated_by_name: who,
  }).select("id").single();
  if (error || !data) done(slug, "artes", "Não foi possível criar o espaço para a imagem.");
  done(slug, `artes/${data.id}`, "Agora é só anexar a sua foto (ou trocar depois) e ajustar os textos se quiser.");
}

export type ArtPromptState = { text?: string; error?: string } | null;

// Não gera a imagem: escreve, com a IA conectada da empresa, um prompt em inglês para colar num gerador de
// imagens por fora (ChatGPT, Gemini, etc.). Depois é só baixar a foto e anexar ("Anexar imagem").
export async function generateArtPrompt(_prev: ArtPromptState, form: FormData): Promise<ArtPromptState> {
  const slug = str(form, "slug");
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, name, segment").eq("slug", slug).maybeSingle();
  if (!client) return { error: "Empresa não encontrada." };
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "campanhas" });
  if (allowed !== true) return { error: "O seu perfil não tem acesso às campanhas." };
  const prompt = str(form, "prompt", 1500);
  if (!prompt) return { error: "Descreva a foto que você quer antes de pedir o prompt." };
  const ai = await aiRuntime(client.id, supabase);
  if (!ai.chain.length) return { error: "Nenhuma IA conectada ainda. Ligue uma em Configurações › Inteligência artificial." };
  if (!ai.underBudget) return { error: budgetNotice(ai.blocked, "O teto de gasto diário de IA já foi atingido hoje. Tente de novo amanhã ou aumente o limite em Configurações › IA.") };
  const instructions = "Você escreve prompts em inglês para geradores de imagem por IA (ChatGPT, Gemini, Midjourney etc.), a partir de um pedido em português de uma empresa de serviços." +
    ` A empresa é "${client.name}"${client.segment ? ` (segmento: ${client.segment})` : ""}.` +
    " O prompt descreve só uma FOTO realista (cenário, assunto, enquadramento, luz e estilo), nunca um cartaz: não inclua texto, palavras, números, preços, logotipo ou marca d'água na imagem," +
    " porque o texto e os preços são adicionados depois, por cima da foto, no editor do sistema." +
    " Devolva só o prompt em inglês, pronto para colar, sem explicações, aspas ou comentários.";
  const res = await chat({ clientId: client.id, chain: ai.chain, task: "copy", instructions, messages: [{ role: "user", content: prompt }] });
  return res.ok ? { text: res.text } : { error: res.error };
}

export async function saveArt(slug: string, id: string, input: { title: string; template: string; content: unknown; captions: Record<string, string>; hashtags: string[]; placements: string[] }) {
  const { supabase, client, allowed, who } = await context(slug);
  if (!allowed) return { ok: false, message: "Sem acesso às campanhas." };
  const placements = input.placements.filter((p): p is PlacementKey => p in PLACEMENTS);
  const captions = Object.fromEntries(Object.entries(input.captions ?? {}).filter(([k, v]) => typeof v === "string" && k.length < 20).map(([k, v]) => [k, v.slice(0, 2200)]));
  const { error } = await supabase.from("content_arts").update({
    title: (input.title || "Arte").slice(0, 120), template: isTemplate(input.template) ? input.template : DEFAULT_TEMPLATE, content: cleanContent(input.content),
    captions, hashtags: (input.hashtags ?? []).filter((x) => typeof x === "string").map((x) => x.slice(0, 40)).slice(0, 15), placements,
    updated_by_name: who, updated_at: new Date().toISOString(),
  }).eq("id", id).eq("client_id", client.id);
  revalidatePath(`/c/${slug}/campanhas/artes`);
  return error ? { ok: false, message: "Não foi possível salvar." } : { ok: true, message: "Salvo" };
}

export async function rewriteArt(form: FormData) {
  const slug = str(form, "slug"), id = str(form, "id");
  const { supabase, client, allowed, who } = await context(slug);
  if (!allowed) done(slug, `artes/${id}`, "Sem acesso às campanhas.");
  const { data: art } = await supabase.from("content_arts").select("prompt, placements, template, content").eq("id", id).eq("client_id", client.id).maybeSingle();
  const prompt = str(form, "prompt", 1500) || art?.prompt;
  if (!art || !prompt) done(slug, `artes/${id}`, "Escreva o pedido para refazer os textos.");
  const { draft } = await withAiModel(supabase, client, prompt!, writeArt(prompt!, art!.placements as PlacementKey[], await getBrand(client.id), client.name, art!.template));
  await supabase.from("content_arts").update({
    prompt, made_by_ai: draft.madeByAI, content: { ...draft.content, photo: (art!.content as { photo?: string | null }).photo ?? null },
    captions: draft.captions, hashtags: draft.hashtags, updated_by_name: who, updated_at: new Date().toISOString(),
  }).eq("id", id).eq("client_id", client.id);
  done(slug, `artes/${id}`, "Textos e legendas refeitos a partir do pedido.");
}

export async function deleteArt(form: FormData) {
  const slug = str(form, "slug");
  const { supabase, client } = await context(slug);
  await supabase.from("content_arts").delete().eq("id", str(form, "id")).eq("client_id", client.id);
  done(slug, "artes", "Arte excluída.");
}

// Campanha de WhatsApp: a arte (quadrada) + a mensagem para uma lista do Radar, na fila de envio.
export async function sendArtCampaign(form: FormData) {
  const slug = str(form, "slug"), id = str(form, "id");
  const { supabase, client, who } = await context(slug);
  const list = SMART_LISTS.find((l) => l.key === str(form, "list"));
  if (!list) done(slug, `artes/${id}`, "Escolha a lista do Radar.");
  const { data: art } = await supabase.from("content_arts").select("title, captions").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!art) done(slug, "artes", "Arte não encontrada.");
  const message = (art!.captions as Record<string, string>).whatsapp || art!.title;
  const rows = (await listRows(client.id, list!.apply, list!.order, 2000)).filter((r) => !r.opt_out);
  if (!rows.length) done(slug, `artes/${id}`, `Ninguém em “${list!.title}” agora.`);
  const media = artPublicUrl(id, "quadrado");
  const { error } = await supabase.from("crm_tasks").insert(rows.map((r) => ({
    client_id: client.id, contact_id: r.id, kind: "mensagem_ia", reason: `Campanha: ${art!.title}`, message, media_url: media, created_by_name: who,
  })));
  done(slug, `artes/${id}`, error ? "Não foi possível criar a campanha." : `${rows.length} ${plural(rows.length, "mensagem", "mensagens")} com a arte na fila do Radar (“${list!.title}”). ${plural(rows.length, "Sai", "Saem")} quando os canais estiverem conectados.`);
}

// ============ Meus modelos ============
// Salva uma arte já pronta como modelo; "variables" são os campos de texto que mudam a cada uso.
export async function saveTemplate(slug: string, artId: string, input: { name: string; variables: string[] }) {
  const { supabase, client, allowed, who } = await context(slug);
  if (!allowed) return { ok: false, message: "Sem acesso às campanhas." };
  const name = (input.name ?? "").trim().slice(0, 80);
  const variables = [...new Set((input.variables ?? []).filter(isVariable))];
  if (!name) return { ok: false, message: "Dê um nome ao modelo." };
  if (!variables.length) return { ok: false, message: "Marque ao menos um campo que muda a cada uso." };
  const { data: art } = await supabase.from("content_arts").select("template, content, placements").eq("id", artId).eq("client_id", client.id).maybeSingle();
  if (!art) return { ok: false, message: "Arte não encontrada." };
  const { error } = await supabase.from("art_templates").insert({
    client_id: client.id, name, template: isTemplate(art.template) ? art.template : DEFAULT_TEMPLATE, content: cleanContent(art.content),
    variables, placements: art.placements ?? [], created_by_name: who,
  });
  revalidatePath(`/c/${slug}/campanhas/artes`);
  return error ? { ok: false, message: "Não foi possível salvar o modelo." } : { ok: true, message: `Modelo “${name}” salvo em Meus modelos.` };
}

// Nasce uma arte nova a partir de um modelo (da Naya ou salvo pela empresa): o conteúdo do modelo com os campos
// variáveis trocados pelo que foi preenchido. Com foto de fundo anexada, ela substitui o degradê da marca.
export async function createFromTemplate(form: FormData) {
  const slug = str(form, "slug"), id = str(form, "id");
  const { supabase, client, allowed, who } = await context(slug);
  if (!allowed) done(slug, "artes", "O seu perfil não tem acesso às campanhas.");
  const official = officialModel(id);
  let tpl: { name: string; template: string; content: unknown; variables: string[]; placements: string[] } | null = null;
  if (official) tpl = { name: official.name, template: DEFAULT_TEMPLATE, content: { ...EMPTY_CONTENT, ...official.content }, variables: official.variables, placements: [] };
  else {
    const { data } = await supabase.from("art_templates").select("name, template, content, variables, placements").eq("id", id).eq("client_id", client.id).maybeSingle();
    if (data) tpl = { ...data, variables: data.variables as string[], placements: (data.placements ?? []) as string[] };
  }
  if (!tpl) done(slug, "artes/modelos", "Modelo não encontrado.");
  const base = cleanContent(tpl!.content);
  const filled: Partial<ArtContent> = {};
  for (const key of tpl!.variables.filter(isVariable)) filled[key as VariableKey] = str(form, key, 300);
  // A foto precisa ser da própria empresa (pasta do bucket "artes" começa pelo id da empresa).
  const photo = str(form, "photo", 400);
  const photoOk = photo.startsWith(`${client.id}/`) && !photo.includes("..");
  const shade = Number(str(form, "shade", 3));
  const content = cleanContent({ ...base, ...filled, ...(photoOk ? { photo, photoFocus: { x: 50, y: 50 }, photoShade: Number.isFinite(shade) && str(form, "shade") !== "" ? shade : base.photoShade } : {}) });
  // Com foto de fundo anexada o visual é sempre "Foto de fundo"; sem foto, modelos antigos mantêm o visual em que foram salvos.
  const template = photoOk || !isTemplate(tpl!.template) ? DEFAULT_TEMPLATE : tpl!.template;
  const chosen = placementsOf(form);
  const saved = tpl!.placements.filter((p): p is PlacementKey => p in PLACEMENTS);
  const placements: PlacementKey[] = chosen.length ? chosen : saved.length ? saved : ["instagram_feed"];
  // Legendas por canal e hashtags saem do mesmo gerador sem IA, a partir do que foi preenchido.
  const pedido = [content.headline, content.subheadline, content.body, content.price ? `R$ ${content.price.replace(/^R\$\s?/, "")}` : ""].filter(Boolean).join(". ");
  const draft = writeArt(pedido || tpl!.name, placements, await getBrand(client.id), client.name, template);
  const { data, error } = await supabase.from("content_arts").insert({
    client_id: client.id, title: (content.headline || tpl!.name).slice(0, 120), prompt: pedido || null, placements, template,
    content, captions: draft.captions, hashtags: draft.hashtags, made_by_ai: false, created_by_name: who, updated_by_name: who,
  }).select("id").single();
  if (error || !data) done(slug, "artes/modelos", "Não foi possível criar a arte a partir do modelo.");
  done(slug, `artes/${data.id}`, `Arte criada a partir do modelo “${tpl!.name}”. Confira e ajuste se quiser.`);
}

export async function deleteTemplate(form: FormData) {
  const slug = str(form, "slug"), id = str(form, "id");
  const { supabase, client, allowed } = await context(slug);
  if (!allowed) done(slug, "artes", "O seu perfil não tem acesso às campanhas.");
  await supabase.from("art_templates").delete().eq("id", id).eq("client_id", client.id);
  done(slug, "artes/modelos", "Modelo excluído. As artes já criadas com ele continuam como estão.");
}
