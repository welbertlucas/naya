"use client";

import { useRef, useState } from "react";
import { createClient } from "@/lib/supabase/browser";

const VIEW = 224; // tamanho do círculo na tela
const OUT = 512; // tamanho da foto salva

type Img = { src: string; w: number; h: number };

// Foto de perfil com ajuste: arraste para posicionar e use o zoom. Salva um recorte quadrado em avatars/<usuário>/.
export function AvatarEditor({ userId, initial, initials }: { userId: string; initial: string | null; initials: string }) {
  const [url, setUrl] = useState(initial);
  const [img, setImg] = useState<Img | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [status, setStatus] = useState("");
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const el = useRef<HTMLImageElement>(null);

  const base = img ? Math.max(VIEW / img.w, VIEW / img.h) : 1;
  const dw = img ? img.w * base * zoom : VIEW;
  const dh = img ? img.h * base * zoom : VIEW;
  const clamp = (p: { x: number; y: number }, w = dw, h = dh) => ({
    x: Math.max(-(w - VIEW) / 2, Math.min((w - VIEW) / 2, p.x)),
    y: Math.max(-(h - VIEW) / 2, Math.min((h - VIEW) / 2, p.y)),
  });
  const left = VIEW / 2 - dw / 2 + pos.x;
  const top = VIEW / 2 - dh / 2 + pos.y;

  function open(src: string) {
    setStatus("Carregando…");
    const probe = new Image();
    probe.crossOrigin = "anonymous";
    probe.onload = () => { setImg({ src, w: probe.naturalWidth, h: probe.naturalHeight }); setZoom(1); setPos({ x: 0, y: 0 }); setStatus("Arraste a foto para posicionar e use o zoom."); };
    probe.onerror = () => setStatus("Não foi possível abrir a foto.");
    probe.src = src;
  }

  function pick(file: File | undefined) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) return setStatus("Use PNG, JPG ou WEBP de até 10 MB.");
    open(URL.createObjectURL(file));
  }

  function setZoomKeep(z: number) {
    if (!img) return;
    const nw = img.w * base * z, nh = img.h * base * z;
    setZoom(z);
    setPos((p) => clamp({ x: (p.x * z) / zoom, y: (p.y * z) / zoom }, nw, nh));
  }

  async function save() {
    if (!img || !el.current) return;
    setStatus("Salvando a foto…");
    const canvas = document.createElement("canvas");
    canvas.width = OUT;
    canvas.height = OUT;
    const ctx = canvas.getContext("2d")!;
    const r = OUT / VIEW;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, OUT, OUT);
    ctx.drawImage(el.current, left * r, top * r, dw * r, dh * r);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.9));
    if (!blob) return setStatus("Não foi possível preparar a foto.");
    const path = `${userId}/${crypto.randomUUID()}.jpg`;
    const supabase = createClient();
    const { error } = await supabase.storage.from("avatars").upload(path, blob, { contentType: "image/jpeg" });
    if (error) return setStatus("Não foi possível enviar a foto.");
    setUrl(supabase.storage.from("avatars").getPublicUrl(path).data.publicUrl);
    setImg(null);
    setStatus("Foto pronta. Clique em Salvar para confirmar.");
  }

  return (
    <div className="flex flex-col gap-3">
      <input type="hidden" name="avatar" value={url ?? ""} />
      {img ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-line bg-ground p-4">
          <div
            className="relative cursor-grab touch-none overflow-hidden rounded-full bg-surface ring-4 ring-accent-soft active:cursor-grabbing"
            style={{ width: VIEW, height: VIEW }}
            onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }; }}
            onPointerMove={(e) => { const d = drag.current; if (d) setPos(clamp({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y })); }}
            onPointerUp={() => { drag.current = null; }}
            role="img"
            aria-label="Ajuste da foto de perfil"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img ref={el} src={img.src} alt="" crossOrigin="anonymous" draggable={false} className="pointer-events-none absolute max-w-none select-none" style={{ width: dw, height: dh, left, top }} />
          </div>
          <label className="flex w-full max-w-60 items-center gap-2 text-xs text-muted">
            Zoom
            <input type="range" min={1} max={3} step={0.01} value={zoom} onChange={(e) => setZoomKeep(Number(e.target.value))} className="flex-1 accent-accent" />
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={save} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink">Usar esta foto</button>
            <button type="button" onClick={() => { setImg(null); setStatus(""); }} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm hover:bg-ground">Cancelar</button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {url ? <img src={url} alt="Sua foto" className="size-20 rounded-full object-cover" /> : <span className="grid size-20 place-items-center rounded-full bg-accent text-2xl font-bold text-white">{initials}</span>}
          <div className="flex flex-col gap-1 text-sm">
            <label className="cursor-pointer text-accent hover:underline">{url ? "Trocar foto" : "Enviar foto"}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} /></label>
            {url && <button type="button" onClick={() => open(url)} className="self-start text-accent hover:underline">Reposicionar foto</button>}
            {url && <button type="button" onClick={() => { setUrl(null); setStatus("Foto removida. Clique em Salvar."); }} className="self-start text-muted hover:text-bad">Remover foto</button>}
          </div>
        </div>
      )}
      <span className="text-xs text-muted">{status || "PNG, JPG ou WEBP. Depois de escolher, você ajusta o enquadramento."}</span>
    </div>
  );
}
