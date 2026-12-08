import Link from "next/link";
import { deleteCopy, saveCopy } from "./actions";
import { AiCopyForm } from "@/components/ai-copy-form";
import { CopyButton } from "@/components/copy-button";
import { Card, Field, Notice, SparkleIcon, buttonClass, inputClass } from "@/components/ui";
import { CHANNELS, type Channel, generateCopies, OBJECTIVES, type Objective, TONES, type Tone } from "@/lib/copies";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const pick = <T extends string>(v: unknown, list: Record<string, unknown>, fallback: T) => (typeof v === "string" && v in list ? (v as T) : fallback);

// Textos e copys (antiga "Legendas e copys"): 3 versões prontas por objetivo e canal (sem custo), ou escrever
// livre com a IA conectada da empresa para qualquer tipo de mensagem ao cliente.
export default async function CopiesPage({ params, searchParams }: PageProps<"/c/[slug]/campanhas/legendas">) {
  const { slug } = await params;
  const sp = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const objective = pick<Objective>(sp.objetivo, OBJECTIVES, "promocao");
  const channel = pick<Channel>(sp.canal, CHANNELS, "instagram");
  const tone = pick<Tone>(sp.tom, TONES, "acolhedor");
  const details = typeof sp.detalhes === "string" ? sp.detalhes.slice(0, 300) : "";
  const serviceId = typeof sp.servico === "string" ? sp.servico : "";
  const [{ data: offerings }, { data: settings }, { data: library }] = await Promise.all([
    supabase.from("offerings").select("id, name, price, promo_price, promo_until, duration_min").eq("client_id", client.id).eq("active", true).order("sort").order("name"),
    supabase.from("client_settings").select("assistant_name").eq("client_id", client.id).maybeSingle(),
    supabase.from("content_copies").select("id, objective, channel, title, body, created_by_name, created_at").eq("client_id", client.id).order("created_at", { ascending: false }).limit(50),
  ]);
  const o = (offerings ?? []).find((x) => x.id === serviceId) ?? null;
  const generated = typeof sp.gerar === "string";
  const copies = generated
    ? generateCopies(
        { objective, channel, tone, details, service: o ? { name: o.name, price: o.price === null ? null : Number(o.price), promoPrice: o.promo_price === null ? null : Number(o.promo_price), promoUntil: o.promo_until, duration: o.duration_min } : null },
        { company: client.name, assistant: settings?.assistant_name ?? "Naya", address: [client.street, client.street_number].filter(Boolean).join(", ") || null, city: client.city, whatsapp: null },
      )
    : [];
  const back = new URLSearchParams(Object.entries({ gerar: "1", objetivo: objective, canal: channel, tom: tone, servico: serviceId, detalhes: details }).filter(([, v]) => v)).toString();

  return (
    <div className="flex flex-col gap-5">
      <Notice message={sp.aviso} />
      <p className="text-sm text-muted">
        Aqui ficam rascunhos livres de legenda e copy. Para o texto que a Meta precisa aprovar antes de a empresa mandar mensagem fora da conversa, veja os <Link href={`/c/${slug}/campanhas/modelos`} className="text-accent hover:underline">Modelos do WhatsApp</Link>.
      </p>
      <Card title="Escrever com IA" note="qualquer texto, para qualquer cliente">
        <p className="mb-3 text-sm text-muted">
          Descreva o que você precisa mandar para um cliente — cobrança de retorno, resposta a uma reclamação, aviso, convite,
          parabéns — e a IA conectada da empresa escreve um texto natural, em bom português. Use como está ou ajuste antes de enviar.
        </p>
        <AiCopyForm slug={slug} />
      </Card>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[380px_1fr]">
        <Card title="O que você quer divulgar?">
          <form className="flex flex-col gap-3">
            <input type="hidden" name="gerar" value="1" />
            <Field label="Objetivo"><select name="objetivo" defaultValue={objective} className={inputClass}>{Object.entries(OBJECTIVES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Onde vai ser publicado"><select name="canal" defaultValue={channel} className={inputClass}>{Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
            <Field label="Serviço (opcional)">
              <select name="servico" defaultValue={serviceId} className={inputClass}>
                <option value="">Nenhum em especial</option>
                {(offerings ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </Field>
            <Field label="Tom"><select name="tom" defaultValue={tone} className={inputClass}>{Object.entries(TONES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Detalhes (opcional): data, condição, frase do cliente…"><textarea name="detalhes" rows={2} defaultValue={details} maxLength={300} className={inputClass} /></Field>
            <button className={`${buttonClass} flex items-center justify-center gap-1.5`}><SparkleIcon /> Gerar legendas</button>
            <p className="text-xs text-muted">O sistema usa o nome da empresa, o endereço, o catálogo (preço e promoção) e o nome da atendente. Sem custo.</p>
          </form>
        </Card>

        <div className="flex flex-col gap-4">
          {generated ? (
            <Card title="3 versões para escolher" note={`${OBJECTIVES[objective]} · ${CHANNELS[channel].label}`}>
              <ul className="flex flex-col gap-3">
                {copies.map((text, i) => (
                  <li key={i} className="flex flex-col gap-2 rounded-xl border border-line p-4">
                    <p className="whitespace-pre-wrap text-sm">{text}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <CopyButton text={text} />
                      <form action={saveCopy}>
                        <input type="hidden" name="slug" value={slug} /><input type="hidden" name="back" value={back} />
                        <input type="hidden" name="objective" value={objective} /><input type="hidden" name="channel" value={channel} />
                        <input type="hidden" name="title" value={o?.name ?? OBJECTIVES[objective]} /><input type="hidden" name="body" value={text} />
                        <button className="rounded-lg border border-line px-3 py-1 text-xs hover:bg-ground">Salvar na biblioteca</button>
                      </form>
                      <span className="text-xs text-muted">{text.length}/{CHANNELS[channel].max} caracteres</span>
                    </div>
                  </li>
                ))}
              </ul>
              {channel === "whatsapp" && <p className="text-xs text-muted">{"{primeiro_nome}"} vira o nome de cada contato no envio.</p>}
            </Card>
          ) : (
            <p className="rounded-xl border border-dashed border-line bg-surface px-4 py-6 text-center text-sm text-muted">Escolha o objetivo e o canal ao lado e clique em “Gerar legendas”.</p>
          )}

          <Card title="Biblioteca" note={`${(library ?? []).length} ${plural((library ?? []).length, "legenda salva", "legendas salvas")}`}>
            {(library ?? []).length ? (
              <ul className="flex flex-col divide-y divide-line">
                {(library ?? []).map((c) => (
                  <li key={c.id} className="flex flex-col gap-1.5 py-3">
                    <span className="text-xs text-muted">{c.title ?? OBJECTIVES[c.objective as Objective]} · {CHANNELS[c.channel as Channel]?.label ?? c.channel} · {c.created_by_name} · {day(c.created_at)}</span>
                    <p className="whitespace-pre-wrap text-sm">{c.body}</p>
                    <div className="flex items-center gap-3">
                      <CopyButton text={c.body} />
                      <form action={deleteCopy}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="back" value={generated ? back : ""} /><input type="hidden" name="id" value={c.id} /><button className="text-xs text-muted hover:text-bad">Remover</button></form>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Nenhuma legenda salva ainda.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}
