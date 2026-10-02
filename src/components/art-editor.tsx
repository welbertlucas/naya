"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { rewriteArt, saveArt, saveTemplate, sendArtCampaign } from "@/app/c/[slug]/campanhas/artes/actions";
import { type ArtContent, CAPTION_LABELS, encodeArt, FORMATS, type FormatKey, PLACEMENTS, type PlacementKey, TEMPLATES, type TemplateKey, VARIABLE_FIELDS, type VariableKey } from "@/lib/arts";
import { downloadArtPptx } from "@/lib/art-pptx";
import { closestFormat, preparePhoto } from "@/lib/photo-prep";
import type { Brand } from "@/lib/brand-kit";
import { createClient } from "@/lib/supabase/browser";

const input = "w-full rounded-lg border border-line bg-ground px-3 py-2 text-sm";
const btn = "rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground disabled:opacity-50";

type Art = { id: string; title: string; prompt: string | null; template: TemplateKey; content: ArtContent; captions: Record<string, string>; hashtags: string[]; placements: PlacementKey[] };

// Editor da arte: textos, modelo, foto e formatos com prévia ao vivo; legendas por canal; e para onde ela vai.
const artFileUrl = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/artes/${path}`;

export function ArtEditor({ slug, clientId, art, photos, lists, brand }: {
  slug: string; clientId: string; art: Art; brand: Brand; photos: { path: string; url: string }[]; lists: { key: string; title: string }[];
}) {
  const [title, setTitle] = useState(art.title);
  const [template, setTemplate] = useState<TemplateKey>(art.template);
  const [c, setC] = useState<ArtContent>(art.content);
  const [captions, setCaptions] = useState(art.captions);
  const [hashtags, setHashtags] = useState(art.hashtags.join(" "));
  const [placements, setPlacements] = useState<PlacementKey[]>(art.placements.length ? art.placements : ["instagram_feed"]);
  const formats = useMemo(() => [...new Set(placements.map((p) => PLACEMENTS[p].format as FormatKey))], [placements]);
  const [format, setFormat] = useState<FormatKey>(formats[0] ?? "feed");
  // Conteúdo "assentado" (meio segundo depois da última tecla): é o que as prévias desenham.
  const [settled, setSettled] = useState<ArtContent>(art.content);
  const preview = useMemo(() => encodeArt({ content: settled, template }), [settled, template]);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("");
  const [tip, setTip] = useState(false);
  const [myPhotos, setMyPhotos] = useState(photos);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [tplOpen, setTplOpen] = useState(false);
  const [tplName, setTplName] = useState("");
  const [tplVars, setTplVars] = useState<VariableKey[]>(["headline"]);
  const [tplMsg, setTplMsg] = useState("");
  const [pptxBusy, setPptxBusy] = useState(false);
  const [dims, setDims] = useState<{ path: string; w: number; h: number } | null>(null);
  const base = `/c/${slug}/campanhas/artes`;
  const set = (patch: Partial<ArtContent>) => { setC((x) => ({ ...x, ...patch })); setDirty(true); };

  useEffect(() => {
    const t = setTimeout(() => setSettled(c), 500);
    return () => clearTimeout(t);
  }, [c]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = () => start(async () => {
    const r = await saveArt(slug, art.id, { title, template, content: c, captions, hashtags: hashtags.split(/\s+/).filter(Boolean), placements });
    setStatus(r.message);
    if (r.ok) setDirty(false);
  });
  // PPTX com camadas editáveis, montado no navegador a partir do que está na tela (não precisa salvar antes).
  async function editInCanva() {
    setPptxBusy(true);
    try {
      await downloadArtPptx({ content: c, template, format, brand, fileName: `${(title || "arte").normalize("NFD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 60) || "arte"}-${format}.pptx` });
      setTip(true);
    } catch {
      setStatus("Não foi possível gerar o arquivo para o Canva.");
    }
    setPptxBusy(false);
  }
  const saveAsTemplate = () => start(async () => {
    const r = await saveTemplate(slug, art.id, { name: tplName, variables: tplVars });
    setTplMsg(r.message);
    if (r.ok) { setTplOpen(false); setTplName(""); }
  });
  async function upload(file: File | undefined) {
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 25 * 1024 * 1024) return setStatus("Envie uma foto PNG, JPG ou WEBP de até 25 MB.");
    setStatus("Preparando a foto…");
    let prep;
    try { prep = await preparePhoto(file); } catch { return setStatus("Não foi possível ler essa foto."); }
    if (prep.blob.size > 8 * 1024 * 1024) return setStatus("A foto continua pesada demais depois de reduzida. Tente outra.");
    setStatus("Enviando a foto…");
    const path = `${clientId}/${crypto.randomUUID()}.${prep.type === "image/png" ? "png" : "jpg"}`;
    const { error } = await createClient().storage.from("artes").upload(path, prep.blob, { contentType: prep.type });
    if (error) return setStatus("Não foi possível enviar a foto.");
    setMyPhotos((p) => [{ path, url: artFileUrl(path) }, ...p]);
    set({ photo: path, photoFocus: { x: 50, y: 50 } });
    setStatus("");
  }
  // Apaga uma foto enviada no criador de artes.
  async function removeUpload(path: string) {
    const { error } = await createClient().storage.from("artes").remove([path]);
    if (error) return setStatus("Não foi possível apagar a foto.");
    setMyPhotos((p) => p.filter((x) => x.path !== path));
    if (c.photo === path) set({ photo: null });
    setConfirmDel(null);
    setStatus("Foto apagada.");
  }
  const png = (f: FormatKey, dl = false) => (dirty ? `${base}/imagem?d=${preview}&f=${f}${dl ? "&dl=1" : ""}` : `${base}/imagem?id=${art.id}&f=${f}${dl ? "&dl=1" : ""}`);
  const captionKeys = [...new Set(placements.map((p) => PLACEMENTS[p].caption))];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <a href={base} className={btn}>← Artes</a>
        <input value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} aria-label="Nome da arte" className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 font-display text-xl font-bold hover:border-line focus:border-line" />
        <span className={`text-xs ${dirty ? "text-warn" : "text-muted"}`} role="status">{pending ? "Salvando…" : dirty ? "Alterações não salvas" : status}</span>
        <button type="button" onClick={save} disabled={pending || !dirty} className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-50">Salvar</button>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_460px]">
        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
            <h3 className="text-sm font-semibold">Modelo</h3>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {(Object.keys(TEMPLATES) as TemplateKey[]).map((t) => (
                <button key={t} type="button" onClick={() => { setTemplate(t); setDirty(true); }} title={TEMPLATES[t].text}
                  className={`flex flex-col gap-1 rounded-lg border p-1 text-[11px] ${template === t ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-accent"}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${base}/imagem?d=${encodeArt({ content: settled, template: t })}&f=quadrado`} alt={TEMPLATES[t].label} loading="lazy" className="aspect-square w-full rounded bg-ground object-cover" />
                  {TEMPLATES[t].label}
                </button>
              ))}
            </div>
          </section>

          <section className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface p-4 md:grid-cols-2">
            <h3 className="text-sm font-semibold md:col-span-2">Textos da arte</h3>
            <label className="flex flex-col gap-1 text-xs text-muted">Selo<input value={c.badge} onChange={(e) => set({ badge: e.target.value })} maxLength={40} placeholder="Ex.: Promoção" className={input} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted">Chamada (botão)<input value={c.cta} onChange={(e) => set({ cta: e.target.value })} maxLength={60} className={input} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted md:col-span-2">Título<input value={c.headline} onChange={(e) => set({ headline: e.target.value })} maxLength={120} className={input} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted md:col-span-2">Subtítulo{template === "depoimento" ? " (nome de quem falou)" : ""}<input value={c.subheadline} onChange={(e) => set({ subheadline: e.target.value })} maxLength={160} className={input} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted md:col-span-2">Texto de apoio (opcional)<input value={c.body} onChange={(e) => set({ body: e.target.value })} maxLength={300} className={input} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted">Preço<input value={c.price} onChange={(e) => set({ price: e.target.value })} maxLength={30} placeholder="R$ 149" className={input} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted">Preço antigo (riscado)<input value={c.oldPrice} onChange={(e) => set({ oldPrice: e.target.value })} maxLength={30} className={input} /></label>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={c.showLogo} onChange={(e) => set({ showLogo: e.target.checked })} /> Mostrar o logo</label>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={c.showContacts} onChange={(e) => set({ showContacts: e.target.checked })} /> Mostrar @ e WhatsApp</label>
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Foto</h3>
              {c.photo && <button type="button" onClick={() => set({ photo: null })} className="rounded-lg border border-line px-3 py-1 text-xs hover:border-bad hover:text-bad">Remover foto da arte</button>}
            </div>
            <p className="text-xs text-muted">Aceita <b>PNG, JPG ou WEBP</b> de até <b>25 MB</b>. A foto é endireitada e reduzida (até 2560 px) antes de enviar. Ideal: <b>1080 px</b> ou mais. Fotos de outras proporções são recortadas; escolha o ponto de foco para controlar o corte.</p>
            {template === "fundo" && (
              <div className="flex flex-col gap-1 rounded-lg border border-line bg-ground p-3 text-xs text-muted">
                {!c.photo && <span className="text-warn">O modelo “Foto de fundo” usa a foto como fundo: escolha ou envie uma foto abaixo.</span>}
                <label className="flex items-center gap-3">Escurecer a foto <b className="w-8 text-ink">{c.photoShade}%</b>
                  <input type="range" min={0} max={85} step={5} value={c.photoShade} onChange={(e) => set({ photoShade: Number(e.target.value) })} className="max-w-64 flex-1 accent-accent" aria-label="Escurecer a foto" />
                </label>
                <span>Aumente se o texto estiver difícil de ler sobre a foto.</span>
              </div>
            )}
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-8">
              <button type="button" onClick={() => set({ photo: null })} className={`grid aspect-square place-items-center rounded-lg border text-[11px] text-muted ${!c.photo ? "border-accent ring-2 ring-accent/30" : "border-line"}`}>Sem foto</button>
              {myPhotos.map((p) => {
                const upload = true;
                return (
                  <div key={p.path} className="relative">
                    <button type="button" onClick={() => set({ photo: p.path })} className={`block w-full overflow-hidden rounded-lg border ${c.photo === p.path ? "border-accent ring-2 ring-accent/30" : "border-line"}`} title="Foto enviada no criador de artes">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt="Foto" loading="lazy" className="aspect-square w-full object-cover" />
                    </button>
                    {upload && (confirmDel === p.path ? (
                      <span className="absolute inset-x-1 bottom-1 flex justify-between gap-1 rounded-md bg-black/75 px-1 py-0.5 text-[10px] text-white">
                        <button type="button" onClick={() => removeUpload(p.path)} className="font-semibold text-red-300">Apagar</button>
                        <button type="button" onClick={() => setConfirmDel(null)}>Não</button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => setConfirmDel(p.path)} aria-label="Apagar foto" className="absolute right-1 top-1 rounded-full bg-black/60 px-1.5 text-xs text-white hover:bg-red-600">✕</button>
                    ))}
                  </div>
                );
              })}
              <label className="grid aspect-square cursor-pointer place-items-center rounded-lg border-2 border-dashed border-line text-[11px] text-muted hover:border-accent">
                + Enviar
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
            </div>
            {c.photo && (() => {
              const url = artFileUrl(c.photo);
              const suggest = dims?.path === c.photo ? closestFormat(dims.w, dims.h) : null;
              const small = dims?.path === c.photo && Math.max(dims.w, dims.h) < 1080;
              return (
                <div className="flex flex-wrap items-start gap-4 rounded-lg border border-line bg-ground p-3">
                  <div className="relative w-44 shrink-0 cursor-crosshair overflow-hidden rounded-md" onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    set({ photoFocus: { x: Math.round(((e.clientX - r.left) / r.width) * 100), y: Math.round(((e.clientY - r.top) / r.height) * 100) } });
                  }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="Foto escolhida" className="block w-full" onLoad={(e) => setDims({ path: c.photo!, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
                    <span className="pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-accent/70 shadow" style={{ left: `${c.photoFocus.x}%`, top: `${c.photoFocus.y}%` }} />
                  </div>
                  <div className="flex min-w-48 flex-1 flex-col gap-1.5 text-xs text-muted">
                    <b className="text-sm text-ink">Ponto de foco</b>
                    <span>Clique na foto no que não pode ser cortado (rosto, produto). Em cada formato o recorte preserva esse ponto.</span>
                    {dims?.path === c.photo && <span>{dims.w} × {dims.h} px.</span>}
                    {suggest && (
                      <span>Essa proporção combina com <b>{FORMATS[suggest].label}</b>.{" "}
                        <button type="button" onClick={() => setFormat(suggest)} className="text-accent hover:underline">Ver nesse formato</button>
                        {!placements.some((p) => PLACEMENTS[p].format === suggest) && <> · <button type="button" onClick={() => { const p = (Object.keys(PLACEMENTS) as PlacementKey[]).find((k) => PLACEMENTS[k].format === suggest); if (p) { setPlacements((x) => [...x, p]); setDirty(true); } setFormat(suggest); }} className="text-accent hover:underline">Usar na arte</button></>}
                      </span>
                    )}
                    {small && <span className="text-warn">A foto é pequena (menos de 1080 px): pode ficar sem nitidez. Prefira uma maior.</span>}
                    <button type="button" onClick={() => set({ photoFocus: { x: 50, y: 50 } })} className="self-start text-accent hover:underline">Centralizar</button>
                  </div>
                </div>
              );
            })()}
            <p className="text-xs text-muted">{myPhotos.length ? "Toque no ✕ para apagar uma foto que não vai mais usar." : "Envie as fotos da empresa aqui: elas ficam disponíveis para todas as artes."}</p>
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
            <h3 className="text-sm font-semibold">Onde vai ser usada</h3>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(PLACEMENTS) as PlacementKey[]).map((k) => (
                <label key={k} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                  <input type="checkbox" checked={placements.includes(k)} onChange={() => { setPlacements((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k])); setDirty(true); }} className="accent-accent" />
                  {PLACEMENTS[k].label}
                </label>
              ))}
            </div>
            <h3 className="mt-2 text-sm font-semibold">Legendas</h3>
            {captionKeys.map((k) => (
              <label key={k} className="flex flex-col gap-1 text-xs text-muted">
                <span className="flex justify-between">{CAPTION_LABELS[k] ?? k}<button type="button" className="text-accent hover:underline" onClick={() => navigator.clipboard.writeText(captions[k] ?? "")}>Copiar</button></span>
                <textarea rows={k === "instagram" || k === "facebook" ? 5 : 3} value={captions[k] ?? ""} onChange={(e) => { setCaptions({ ...captions, [k]: e.target.value }); setDirty(true); }} className={input} />
                {k === "whatsapp" && <span>{"{primeiro_nome}"} vira o nome de cada contato no envio.</span>}
              </label>
            ))}
            <label className="flex flex-col gap-1 text-xs text-muted">Hashtags<input value={hashtags} onChange={(e) => { setHashtags(e.target.value); setDirty(true); }} className={input} /></label>
          </section>

          <form action={rewriteArt} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4">
            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={art.id} />
            <h3 className="text-sm font-semibold">Refazer os textos a partir de um novo pedido</h3>
            <textarea name="prompt" rows={2} defaultValue={art.prompt ?? ""} className={input} />
            <button disabled={dirty} className={`${btn} self-start`} title={dirty ? "Salve antes" : undefined}>Refazer textos e legendas</button>
          </form>
        </div>

        <aside className="flex flex-col gap-3 xl:sticky xl:top-20 xl:self-start">
          <div className="flex flex-wrap gap-1 rounded-lg bg-ground p-1 text-xs">
            {(Object.keys(FORMATS) as FormatKey[]).map((f) => (
              <button key={f} type="button" onClick={() => setFormat(f)} className={`rounded-md px-2.5 py-1 ${format === f ? "bg-surface font-semibold shadow-sm" : "text-muted"} ${formats.includes(f) ? "" : "opacity-60"}`} title={FORMATS[f].hint}>
                {FORMATS[f].label}
              </button>
            ))}
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`${base}/imagem?d=${preview}&f=${format}`} alt="Prévia da arte" className="w-full rounded-xl border border-line bg-ground shadow-sm" style={{ aspectRatio: `${FORMATS[format].w} / ${FORMATS[format].h}` }} />
          <span className="text-center text-[11px] text-muted">{FORMATS[format].w} × {FORMATS[format].h} · {FORMATS[format].hint}</span>
          <div className="flex flex-wrap gap-2">
            <a href={png(format, true)} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-ink">Baixar imagem</a>
            <span className="relative">
              <button type="button" className={btn} disabled={pptxBusy} onClick={editInCanva}>{pptxBusy ? "Gerando…" : "Editar no Canva (PPTX)"}</button>
              {tip && (
                <span role="status" className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-line bg-surface p-3 text-xs shadow-lg">
                  O arquivo <b>.pptx</b> foi baixado, com textos, formas, foto e logo em camadas separadas. No Canva: <b>Criar design → Importar arquivo</b> e escolha o arquivo.
                  <a href="https://www.canva.com/" target="_blank" rel="noopener" className="mt-2 block text-accent hover:underline">Abrir o Canva</a>
                  <button type="button" onClick={() => setTip(false)} className="mt-1 block text-accent hover:underline">Entendi</button>
                </span>
              )}
            </span>
          </div>
          <p className="text-[11px] text-muted">Textos, modelo e foto se editam aqui. Para mexer livremente no desenho, use “Editar no Canva (PPTX)”.</p>

          <section className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3">
            <h3 className="text-sm font-semibold">Meus modelos</h3>
            {tplOpen ? (
              <>
                <input value={tplName} onChange={(e) => setTplName(e.target.value)} maxLength={80} placeholder="Nome do modelo (ex.: Promoção da semana)" aria-label="Nome do modelo" className={input} />
                <p className="text-xs text-muted">Marque o que muda a cada uso. O resto (modelo visual, foto, logo, cores) fica como está.</p>
                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(VARIABLE_FIELDS) as VariableKey[]).map((k) => (
                    <label key={k} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                      <input type="checkbox" checked={tplVars.includes(k)} onChange={() => setTplVars((v) => (v.includes(k) ? v.filter((x) => x !== k) : [...v, k]))} className="accent-accent" />
                      {VARIABLE_FIELDS[k]}
                    </label>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={saveAsTemplate} disabled={pending || dirty} title={dirty ? "Salve a arte antes" : undefined} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-50">Salvar modelo</button>
                  <button type="button" onClick={() => setTplOpen(false)} className={btn}>Cancelar</button>
                </div>
                {dirty && <p className="text-xs text-warn">Salve a arte antes: o modelo guarda a versão salva.</p>}
              </>
            ) : (
              <button type="button" onClick={() => { setTplOpen(true); setTplMsg(""); }} className={`${btn} self-start`}>Salvar como modelo</button>
            )}
            {tplMsg && <p className="text-xs text-muted" role="status">{tplMsg}</p>}
          </section>

          <form action={sendArtCampaign} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3">
            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={art.id} />
            <h3 className="text-sm font-semibold">Campanha de WhatsApp</h3>
            <p className="text-xs text-muted">Manda a arte (quadrada) + a mensagem da campanha para uma lista do Radar. Quem pediu para não receber fica de fora. Sai quando os canais estiverem conectados.</p>
            <select name="list" className={input} defaultValue={lists[0]?.key}>{lists.map((l) => <option key={l.key} value={l.key}>{l.title}</option>)}</select>
            <button disabled={dirty || !captions.whatsapp} className={`${btn} self-start`} title={!captions.whatsapp ? "Marque “Campanha de WhatsApp” e escreva a mensagem" : undefined}>Colocar na fila de envio</button>
          </form>
          {dirty && <p className="text-xs text-warn">Salve antes de mandar a campanha.</p>}
        </aside>
      </div>
    </div>
  );
}
