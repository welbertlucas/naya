"use client";

import { useEffect, useState } from "react";

// O QR é uma senha de login: fica só neste estado, em memória. Sem log, sem armazenamento, sem cache.
type View = { kind: "carregando" } | { kind: "qr"; src: string } | { kind: "conectado" } | { kind: "erro"; message: string };

export function QrEnsaio({ channelId }: { channelId: string }) {
  const [view, setView] = useState<View>({ kind: "carregando" });

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => { if (!stopped) timer = setTimeout(load, 10_000); };
    async function load() {
      try {
        const res = await fetch(`/api/gateway/${channelId}/qr`, { cache: "no-store", credentials: "same-origin" });
        const body = (await res.json().catch(() => ({}))) as { status?: string; qr?: string; error?: string };
        if (stopped) return;
        if (res.ok && body.status === "aguardando_qr" && typeof body.qr === "string") { setView({ kind: "qr", src: body.qr }); return next(); }
        if (res.ok && body.status === "conectado") { setView({ kind: "conectado" }); return; }
        if (res.status === 502) return next(); // gateway ainda sem QR: tenta de novo
        setView({ kind: "erro", message: body.error ?? "Não foi possível obter o QR." });
      } catch {
        next(); // falha de rede passageira
      }
    }
    load();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [channelId]);

  if (view.kind === "qr") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={view.src} alt="QR Code para conectar o WhatsApp" width={280} height={280} className="rounded bg-white p-2" />;
  }
  if (view.kind === "conectado") return <p className="font-medium">WhatsApp conectado.</p>;
  if (view.kind === "erro") return <p className="text-sm text-red-600">{view.message}</p>;
  return <p className="text-sm">Gerando o QR…</p>;
}
