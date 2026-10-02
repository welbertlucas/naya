"use client";

import { useState } from "react";
import { saveBrandKit } from "@/app/c/[slug]/configuracoes/marca/actions";
import { type Brand, type BrandColors, brandFileUrl, COLOR_LABELS, FONTS, brandFontsHref, NAYA_COLORS } from "@/lib/brand-kit";
import { createClient } from "@/lib/supabase/browser";

const input = "w-full rounded-lg border border-line bg-ground px-3 py-2 text-sm";
type Files = { logo: string | null; logoLight: string | null; photos: string[] };
const pathOf = (url: string | null) => (url ? url.split("/storage/v1/object/public/marca/")[1] ?? null : null);

// Formulário do kit da marca com prévia ao vivo (capa de apresentação e uma arte).
export function BrandKitForm({ slug, clientId, brand, companyName }: { slug: string; clientId: string; brand: Brand; companyName: string }) {
  const [colors, setColors] = useState<BrandColors>(brand.custom ? brand.colors : NAYA_COLORS);
  const [files, setFiles] = useState<Files>({ logo: pathOf(brand.logoUrl), logoLight: pathOf(brand.logoLightUrl), photos: brand.photos.map((p) => p.path) });
  const [fonts, setFonts] = useState({ h: brand.fontHeading ?? "", b: brand.fontBody ?? "" });
  const [name, setName] = useState(brand.name ?? companyName);
  const [slogan, setSlogan] = useState(brand.slogan ?? "");
  const [status, setStatus] = useState("");
  const fontsHref = brandFontsHref([fonts.h, fonts.b]);

  async function upload(file: File | undefined, kind: "logo" | "logoLight" | "photo") {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return setStatus("Use PNG, JPG ou WEBP.");
    if (file.size > 8 * 1024 * 1024) return setStatus("Cada arquivo pode ter até 8 MB.");
    setStatus("Enviando…");
    const path = `${clientId}/${kind === "photo" ? "fotos" : "logo"}/${crypto.randomUUID()}.${file.type.split("/")[1].replace("jpeg", "jpg")}`;
    const { error } = await createClient().storage.from("marca").upload(path, file, { contentType: file.type });
    if (error) return setStatus("Não foi possível enviar o arquivo.");
    setFiles((f) => (kind === "photo" ? { ...f, photos: [...f.photos, path].slice(0, 24) } : { ...f, [kind]: path }));
    setStatus("");
  }

  const logo = files.logo ? brandFileUrl(files.logo) : null;
  const logoLight = files.logoLight ? brandFileUrl(files.logoLight) : logo;
  const photo = files.photos[0] ? brandFileUrl(files.photos[0]) : null;
  const fh = fonts.h ? `"${fonts.h}", sans-serif` : undefined, fb = fonts.b ? `"${fonts.b}", sans-serif` : undefined;

  return (
    <form action={saveBrandKit} className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_420px]">
      {fontsHref && <link rel="stylesheet" href={fontsHref} />}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="logo_path" value={files.logo ?? ""} />
      <input type="hidden" name="logo_light_path" value={files.logoLight ?? ""} />
      {files.photos.map((p) => <input key={p} type="hidden" name="photos" value={p} />)}

      <div className="flex flex-col gap-5">
        <section className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface p-5 md:grid-cols-2">
          <h2 className="font-display text-lg font-semibold md:col-span-2">Identidade</h2>
          <label className="flex flex-col gap-1 text-xs text-muted">Nome como aparece nas artes<input name="display_name" value={name} onChange={(e) => setName(e.target.value)} className={input} /></label>
          <label className="flex flex-col gap-1 text-xs text-muted">Slogan (opcional)<input name="slogan" value={slogan} onChange={(e) => setSlogan(e.target.value)} className={input} /></label>
          <label className="flex flex-col gap-1 text-xs text-muted">Logo (fundo claro)
            <input type="file" accept="image/png,image/jpeg,image/webp" className="text-sm" onChange={(e) => upload(e.target.files?.[0], "logo")} />
            {logo && <span className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={logo} alt="Logo" className="h-10 rounded bg-white p-1" /><button type="button" className="text-bad hover:underline" onClick={() => setFiles((f) => ({ ...f, logo: null }))}>remover</button></span>}
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">Logo para fundo escuro (opcional)
            <input type="file" accept="image/png,image/jpeg,image/webp" className="text-sm" onChange={(e) => upload(e.target.files?.[0], "logoLight")} />
            {files.logoLight && <span className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={brandFileUrl(files.logoLight)} alt="Logo para fundo escuro" className="h-10 rounded bg-[#15201B] p-1" /><button type="button" className="text-bad hover:underline" onClick={() => setFiles((f) => ({ ...f, logoLight: null }))}>remover</button></span>}
          </label>
        </section>

        <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5">
          <h2 className="font-display text-lg font-semibold">Cores</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {(Object.keys(COLOR_LABELS) as (keyof BrandColors)[]).map((k) => (
              <label key={k} className="flex flex-col gap-1 text-xs text-muted">{COLOR_LABELS[k]}
                <span className="flex items-center gap-2">
                  <input type="color" name={`color_${k}`} value={colors[k]} onChange={(e) => setColors({ ...colors, [k]: e.target.value })} className="h-9 w-12 cursor-pointer rounded border border-line" />
                  <span className="font-mono text-[11px]">{colors[k]}</span>
                </span>
              </label>
            ))}
          </div>
          <button type="button" onClick={() => setColors(NAYA_COLORS)} className="self-start text-xs text-muted hover:underline">Voltar às cores padrão</button>
        </section>

        <section className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface p-5 md:grid-cols-2">
          <h2 className="font-display text-lg font-semibold md:col-span-2">Fontes</h2>
          <label className="flex flex-col gap-1 text-xs text-muted">Títulos
            <select name="font_heading" value={fonts.h} onChange={(e) => setFonts({ ...fonts, h: e.target.value })} className={input}>
              <option value="">Padrão</option>{FONTS.map((f) => <option key={f}>{f}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">Textos
            <select name="font_body" value={fonts.b} onChange={(e) => setFonts({ ...fonts, b: e.target.value })} className={input}>
              <option value="">Padrão</option>{FONTS.map((f) => <option key={f}>{f}</option>)}
            </select>
          </label>
        </section>

        <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5">
          <h2 className="font-display text-lg font-semibold">Fotos da marca</h2>
          <p className="text-xs text-muted">Fotos do espaço, da equipe, dos atendimentos e dos produtos. As artes usam essas fotos. Até 24, em PNG, JPG ou WEBP de até 8 MB (ideal: 1080 × 1350 px ou maior).</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {files.photos.map((p) => (
              <div key={p} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={brandFileUrl(p)} alt="Foto da marca" className="aspect-square w-full rounded-lg object-cover" />
                <button type="button" onClick={() => setFiles((f) => ({ ...f, photos: f.photos.filter((x) => x !== p) }))} className="absolute right-1 top-1 rounded-full bg-black/60 px-1.5 text-xs text-white" aria-label="Remover foto">✕</button>
              </div>
            ))}
            {files.photos.length < 24 && (
              <label className="grid aspect-square cursor-pointer place-items-center rounded-lg border-2 border-dashed border-line text-xs text-muted hover:border-accent">
                + Foto
                <input type="file" accept="image/png,image/jpeg,image/webp" multiple className="sr-only" onChange={async (e) => { for (const f of Array.from(e.target.files ?? [])) await upload(f, "photo"); e.target.value = ""; }} />
              </label>
            )}
          </div>
        </section>

        <section className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface p-5 md:grid-cols-3">
          <h2 className="font-display text-lg font-semibold md:col-span-3">Contatos que aparecem nas artes</h2>
          <label className="flex flex-col gap-1 text-xs text-muted">Instagram<input name="instagram" defaultValue={brand.instagram ?? ""} placeholder="@suaempresa" className={input} /></label>
          <label className="flex flex-col gap-1 text-xs text-muted">WhatsApp<input name="whatsapp" defaultValue={brand.whatsapp ?? ""} placeholder="(11) 99999-9999" className={input} /></label>
          <label className="flex flex-col gap-1 text-xs text-muted">Site<input name="site" defaultValue={brand.site ?? ""} placeholder="suaempresa.com.br" className={input} /></label>
        </section>
        <div className="flex items-center gap-3">
          <button disabled={status === "Enviando…"} className="rounded-lg bg-accent px-5 py-2 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-50">Salvar kit da marca</button>
          {status && <span className="text-sm text-muted" role="status">{status}</span>}
        </div>
      </div>

      <aside className="flex flex-col gap-3 xl:sticky xl:top-20 xl:self-start">
        <span className="text-xs text-muted">Prévia</span>
        <div className="relative aspect-video overflow-hidden rounded-xl p-6 text-white" style={{ background: colors.dark, fontFamily: fb }}>
          <div className="absolute -right-10 -top-16 size-48 rounded-full opacity-70 blur-xl" style={{ background: colors.primary }} />
          <div className="relative flex h-full flex-col justify-center gap-1">
            <span className="text-[10px] uppercase tracking-widest" style={{ color: colors.accent }}>{name}</span>
            <span className="text-2xl font-bold leading-tight" style={{ fontFamily: fh }}>Relatório de resultados</span>
            <span className="text-xs opacity-80">01/09 a 30/09</span>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logoLight && <img src={logoLight} alt="" className="absolute bottom-4 left-6 h-6" />}
        </div>
        <div className="relative aspect-[4/5] overflow-hidden rounded-xl" style={{ background: colors.light, fontFamily: fb }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {photo ? <img src={photo} alt="" className="absolute inset-0 h-3/5 w-full object-cover" /> : <div className="absolute inset-0 h-3/5" style={{ background: `linear-gradient(135deg, ${colors.primary}, ${colors.secondary})` }} />}
          <div className="absolute inset-x-0 bottom-0 flex h-[45%] flex-col justify-center gap-2 rounded-t-3xl p-5" style={{ background: colors.light }}>
            <span className="self-start rounded-full px-2 py-0.5 text-[10px] font-semibold text-white" style={{ background: colors.accent }}>PROMOÇÃO</span>
            <span className="text-xl font-bold leading-tight" style={{ color: colors.dark, fontFamily: fh }}>Pacote de 4 sessões por R$ 149</span>
            <span className="text-xs" style={{ color: colors.secondary }}>{slogan || "Agende pelo WhatsApp"}</span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {logo && <img src={logo} alt="" className="h-5 self-end" />}
          </div>
        </div>
      </aside>
    </form>
  );
}
