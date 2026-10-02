"use client";

import { useEffect, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { createFromTemplate } from "@/app/c/[slug]/campanhas/artes/actions";
import { type ArtContent, encodeArt, PLACEMENTS, type PlacementKey, type TemplateKey, VARIABLE_FIELDS, type VariableKey } from "@/lib/arts";
import { preparePhoto } from "@/lib/photo-prep";
import { createClient } from "@/lib/supabase/browser";

const input = "w-full rounded-lg border border-line bg-ground px-3 py-2 text-sm";
const artFileUrl = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/artes/${path}`;

function Submit() {
  const { pending } = useFormStatus();
  return <button disabled={pending} className="self-start rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-60">{pending ? "Criando…" : "Criar arte"}</button>;
}

// Usar um modelo: só os campos que mudam, foto de fundo opcional (no lugar do degradê da marca) e prévia ao vivo.
export function ArtModelForm({ slug, clientId, id, content, template, variables, placements, photos }: {
  slug: string; clientId: string; id: string; content: ArtContent; template: TemplateKey; variables: VariableKey[]; placements: PlacementKey[]; photos: { path: string; url: string }[];
}) {
  const [values, setValues] = useState<Partial<Record<VariableKey, string>>>(() => Object.fromEntries(variables.map((k) => [k, content[k]])));
  const [photo, setPhoto] = useState<string>("");
  const [shade, setShade] = useState(content.photoShade);
  const [mine, setMine] = useState(photos);
  const [status, setStatus] = useState("");
  const [settled, setSettled] = useState({ values, photo, shade });
  useEffect(() => {
    const t = setTimeout(() => setSettled({ values, photo, shade }), 500);
    return () => clearTimeout(t);
  }, [values, photo, shade]);
  const preview = useMemo(
    () => encodeArt({ content: { ...content, ...settled.values, ...(settled.photo ? { photo: settled.photo, photoShade: settled.shade, photoFocus: { x: 50, y: 50 } } : {}) }, template: settled.photo ? "fundo" : template }),
    [content, settled, template],
  );

  async function upload(file: File | undefined) {
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 25 * 1024 * 1024) return setStatus("Envie uma foto PNG, JPG ou WEBP de até 25 MB.");
    setStatus("Preparando a foto…");
    try {
      const prep = await preparePhoto(file);
      if (prep.blob.size > 8 * 1024 * 1024) return setStatus("A foto continua pesada demais depois de reduzida. Tente outra.");
      const path = `${clientId}/${crypto.randomUUID()}.${prep.type === "image/png" ? "png" : "jpg"}`;
      const { error } = await createClient().storage.from("artes").upload(path, prep.blob, { contentType: prep.type });
      if (error) return setStatus("Não foi possível enviar a foto.");
      setMine((p) => [{ path, url: artFileUrl(path) }, ...p]);
      setPhoto(path);
      setStatus("");
    } catch {
      setStatus("Não foi possível ler essa foto.");
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-[1fr_360px]">
      <form action={createFromTemplate} className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} />
        <input type="hidden" name="photo" value={photo} /><input type="hidden" name="shade" value={photo ? shade : ""} />
        <h3 className="text-sm font-semibold">O que muda desta vez</h3>
        {variables.map((k) => (
          <label key={k} className="flex flex-col gap-1 text-xs text-muted">{VARIABLE_FIELDS[k]}
            <input name={k} value={values[k] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))} maxLength={k === "body" ? 300 : 160} className={input} />
          </label>
        ))}

        <h3 className="mt-1 text-sm font-semibold">Foto de fundo <span className="font-normal text-muted">(opcional)</span></h3>
        <p className="text-xs text-muted">Sem foto, o fundo usa as cores da marca. Com foto, ela ocupa a arte inteira no lugar das cores.</p>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
          <button type="button" onClick={() => setPhoto("")} className={`grid aspect-square place-items-center rounded-lg border text-[11px] text-muted ${!photo ? "border-accent ring-2 ring-accent/30" : "border-line"}`}>Cores da marca</button>
          {mine.map((p) => (
            <button key={p.path} type="button" onClick={() => setPhoto(p.path)} className={`overflow-hidden rounded-lg border ${photo === p.path ? "border-accent ring-2 ring-accent/30" : "border-line"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt="Foto" loading="lazy" className="aspect-square w-full object-cover" />
            </button>
          ))}
          <label className="grid aspect-square cursor-pointer place-items-center rounded-lg border-2 border-dashed border-line text-[11px] text-muted hover:border-accent">
            + Enviar
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
        </div>
        {photo && (
          <label className="flex items-center gap-3 text-xs text-muted">Escurecer a foto <b className="w-8 text-ink">{shade}%</b>
            <input type="range" min={0} max={85} step={5} value={shade} onChange={(e) => setShade(Number(e.target.value))} className="max-w-64 flex-1 accent-accent" aria-label="Escurecer a foto" />
          </label>
        )}
        {status && <p className="text-xs text-muted" role="status">{status}</p>}

        <h3 className="mt-1 text-sm font-semibold">Onde vai ser usada</h3>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(PLACEMENTS) as PlacementKey[]).map((k) => (
            <label key={k} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
              <input type="checkbox" name="placements" value={k} defaultChecked={placements.length ? placements.includes(k) : k === "instagram_feed"} className="accent-accent" />
              {PLACEMENTS[k].label}
            </label>
          ))}
        </div>
        <Submit />
        <p className="text-xs text-muted">A arte abre no editor para você conferir, ajustar e baixar.</p>
      </form>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/c/${slug}/campanhas/artes/imagem?d=${preview}&f=quadrado`} alt="Prévia da arte" className="w-full self-start rounded-xl border border-line bg-ground shadow-sm" />
    </div>
  );
}
