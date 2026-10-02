"use client";

import { useState } from "react";
import { saveBrandKit } from "@/app/c/[slug]/configuracoes/marca/actions";
import { LogoEditor, type LogoSource } from "@/components/logo-editor";
import { type Brand, type BrandColors, brandFileUrl, COLOR_LABELS, FONTS, brandFontsHref, NAYA_COLORS } from "@/lib/brand-kit";
import { createClient } from "@/lib/supabase/browser";

const input = "w-full rounded-lg border border-line bg-ground px-3 py-2 text-sm";
type Files = { logo: string | null; logoLight: string | null };
type Kind = "logo" | "logoLight";
const MAX_MB = 8; // limite do armazenamento da marca
const LIMITS = `PNG, JPG ou WEBP · até ${MAX_MB} MB · ideal: PNG com fundo transparente e pelo menos 600 px de largura`;
const pathOf = (url: string | null) => (url ? url.split("/storage/v1/object/public/marca/")[1] ?? null : null);

// Formulário do kit da marca com prévia ao vivo (capa de apresentação e uma arte).
export function BrandKitForm({ slug, clientId, brand, companyName }: { slug: string; clientId: string; brand: Brand; companyName: string }) {
  const [colors, setColors] = useState<BrandColors>(brand.custom ? brand.colors : NAYA_COLORS);
  const [files, setFiles] = useState<Files>({ logo: pathOf(brand.logoUrl), logoLight: pathOf(brand.logoLightUrl) });
  const [fonts, setFonts] = useState({ h: brand.fontHeading ?? "", b: brand.fontBody ?? "" });
  const [name, setName] = useState(brand.name ?? companyName);
  const [slogan, setSlogan] = useState(brand.slogan ?? "");
  const [status, setStatus] = useState("");
  const fontsHref = brandFontsHref([fonts.h, fonts.b]);

  const [edit, setEdit] = useState<{ kind: Kind; source: LogoSource } | null>(null);

  // Escolher o arquivo: confere formato e tamanho (com a mensagem exata) e abre o ajuste do logo.
  function pick(file: File | undefined, kind: Kind) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return setStatus(`“${file.name}” não é um formato aceito. Use PNG, JPG ou WEBP.`);
    if (file.size > MAX_MB * 1024 * 1024) return setStatus(`“${file.name}” tem ${(file.size / 1024 / 1024).toFixed(1)} MB. O máximo é ${MAX_MB} MB: reduza a imagem e tente de novo.`);
    openEditor(URL.createObjectURL(file), kind);
  }
  function openEditor(src: string, kind: Kind) {
    setStatus("Abrindo o logo…");
    const probe = new Image();
    probe.crossOrigin = "anonymous";
    probe.onload = () => { setEdit({ kind, source: { src, width: probe.naturalWidth, height: probe.naturalHeight } }); setStatus(""); };
    probe.onerror = () => setStatus("Não foi possível abrir essa imagem.");
    probe.src = src;
  }
  async function saveLogo(png: Blob) {
    if (!edit) return;
    setStatus("Enviando…");
    const path = `${clientId}/logo/${crypto.randomUUID()}.png`;
    const { error } = await createClient().storage.from("marca").upload(path, png, { contentType: "image/png" });
    if (error) return setStatus("Não foi possível enviar o arquivo.");
    setFiles((f) => ({ ...f, [edit.kind]: path }));
    setEdit(null);
    setStatus("Logo pronto. Clique em Salvar kit da marca para confirmar.");
  }

  const logo = files.logo ? brandFileUrl(files.logo) : null;
  const logoLight = files.logoLight ? brandFileUrl(files.logoLight) : logo;
  const fh = fonts.h ? `"${fonts.h}", sans-serif` : undefined, fb = fonts.b ? `"${fonts.b}", sans-serif` : undefined;

  return (
    <form action={saveBrandKit} className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_420px]">
      {fontsHref && <link rel="stylesheet" href={fontsHref} />}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="logo_path" value={files.logo ?? ""} />
      <input type="hidden" name="logo_light_path" value={files.logoLight ?? ""} />

      <div className="flex flex-col gap-5">
        <section className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface p-5 md:grid-cols-2">
          <h2 className="font-display text-lg font-semibold md:col-span-2">Identidade</h2>
          <label className="flex flex-col gap-1 text-xs text-muted">Nome como aparece nas artes<input name="display_name" value={name} onChange={(e) => setName(e.target.value)} className={input} /></label>
          <label className="flex flex-col gap-1 text-xs text-muted">Slogan (opcional)<input name="slogan" value={slogan} onChange={(e) => setSlogan(e.target.value)} className={input} /></label>
          {(["logo", "logoLight"] as Kind[]).map((kind) => {
            const path = files[kind], dark = kind === "logoLight";
            return (
              <div key={kind} className="flex flex-col gap-1.5 text-xs text-muted">
                <span>{dark ? "Logo para fundo escuro (opcional)" : "Logo (fundo claro)"}</span>
                <input type="file" aria-label={dark ? "Enviar logo para fundo escuro" : "Enviar logo"} accept="image/png,image/jpeg,image/webp" className="text-sm" onChange={(e) => { pick(e.target.files?.[0], kind); e.target.value = ""; }} />
                <span>{LIMITS}</span>
                {path && !edit && (
                  <span className="flex flex-wrap items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={brandFileUrl(path)} alt={dark ? "Logo para fundo escuro" : "Logo"} className={`h-10 rounded p-1 ${dark ? "bg-[#15201B]" : "bg-white"}`} />
                    <button type="button" className="text-accent hover:underline" onClick={() => openEditor(brandFileUrl(path), kind)}>Reposicionar</button>
                    <button type="button" className="text-bad hover:underline" onClick={() => setFiles((f) => ({ ...f, [kind]: null }))}>remover</button>
                  </span>
                )}
              </div>
            );
          })}
          {edit && (
            <div className="md:col-span-2">
              <h3 className="mb-2 text-sm font-semibold">{edit.kind === "logoLight" ? "Ajustar o logo para fundo escuro" : "Ajustar o logo"}</h3>
              <LogoEditor source={edit.source} dark={edit.kind === "logoLight"} onDone={saveLogo} onCancel={() => setEdit(null)} />
            </div>
          )}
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

        <section className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface p-5 md:grid-cols-3">
          <h2 className="font-display text-lg font-semibold md:col-span-3">Contatos que aparecem nas artes</h2>
          <label className="flex flex-col gap-1 text-xs text-muted">Instagram<input name="instagram" defaultValue={brand.instagram ?? ""} placeholder="@suaempresa" className={input} /></label>
          <label className="flex flex-col gap-1 text-xs text-muted">WhatsApp<input name="whatsapp" defaultValue={brand.whatsapp ?? ""} placeholder="(11) 99999-9999" className={input} /></label>
          <label className="flex flex-col gap-1 text-xs text-muted">Site<input name="site" defaultValue={brand.site ?? ""} placeholder="suaempresa.com.br" className={input} /></label>
        </section>
        <div className="flex items-center gap-3">
          <button disabled={status === "Enviando…" || !!edit} className="rounded-lg bg-accent px-5 py-2 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-50">Salvar kit da marca</button>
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
          <div className="absolute inset-0 h-3/5" style={{ background: `linear-gradient(135deg, ${colors.primary}, ${colors.secondary})` }} />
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
