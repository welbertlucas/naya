"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { AttachIcon } from "@/components/ui";
import { MEDIA_MAX_BYTES, MEDIA_TYPES } from "@/lib/media";

// Botão "Adicionar imagem": envia direto para a pasta da empresa e guarda o link num campo escondido do formulário.
export function ImageField({ clientId, name = "image_url", defaultUrl, label = "Imagem (opcional)" }: {
  clientId: string; name?: string; defaultUrl?: string | null; label?: string;
}) {
  const [url, setUrl] = useState(defaultUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!MEDIA_TYPES.includes(file.type)) return setError("Use uma imagem PNG, JPG ou WEBP.");
    if (file.size > MEDIA_MAX_BYTES) return setError("A imagem precisa ter até 5 MB.");
    setBusy(true);
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `${clientId}/${crypto.randomUUID()}.${ext}`;
    const supabase = createClient();
    const { error: up } = await supabase.storage.from("midias").upload(path, file, { contentType: file.type });
    setBusy(false);
    if (up) return setError("Não foi possível enviar a imagem (seu perfil pode não ter permissão).");
    setUrl(supabase.storage.from("midias").getPublicUrl(path).data.publicUrl);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-muted">{label}</span>
      <input type="hidden" name={name} value={url} />
      {url ? (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="" className="size-20 rounded-lg border border-line object-cover" />
          <button type="button" onClick={() => setUrl("")} className="text-xs text-muted hover:text-bad">Remover imagem</button>
        </div>
      ) : (
        <label className={`inline-flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-sm hover:border-accent ${busy ? "opacity-60" : ""}`}>
          <AttachIcon /> {busy ? "Enviando…" : "Adicionar imagem"}
          <input type="file" accept={MEDIA_TYPES.join(",")} className="sr-only" disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
        </label>
      )}
      {error && <span className="text-xs text-bad">{error}</span>}
    </div>
  );
}
