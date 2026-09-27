"use client";

import Link from "next/link";
import { useState } from "react";
import type { Brand } from "@/lib/brand-kit";
import type { Slide } from "@/lib/report-builder";

const btn = "flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground disabled:opacity-50";
type Meta = { title: string; client: string; footer: string; brand?: Brand };

// Abre o Canva numa aba nova e baixa o PowerPoint para importar lá (o Canva não recebe o arquivo por link).
export async function openInCanva(meta: Meta, slides: Slide[], fileName: string) {
  window.open("https://www.canva.com/", "_blank", "noopener");
  const { downloadPptx } = await import("@/lib/report-pptx");
  await downloadPptx(meta, slides, `${fileName}.pptx`);
}

export function CanvaButton({ meta, slides, fileName, className = btn }: { meta: Meta; slides: Slide[]; fileName: string; className?: string }) {
  const [tip, setTip] = useState(false);
  return (
    <span className="relative">
      <button type="button" className={className} onClick={async () => { setTip(true); await openInCanva(meta, slides, fileName); }}>Abrir no Canva</button>
      {tip && (
        <span role="status" className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-line bg-surface p-3 text-left text-xs text-ink shadow-lg">
          O arquivo foi baixado e o Canva abriu numa aba nova. No Canva, clique em <b>Criar design → Importar arquivo</b> e escolha o arquivo <b>{fileName}.pptx</b> para editar.
          <button type="button" onClick={() => setTip(false)} className="mt-2 block text-accent hover:underline">Entendi</button>
        </span>
      )}
    </span>
  );
}

// Barra do relatório guardado: apresentar, editar a capa e os próximos passos, PDF, PowerPoint e Canva.
export function ReportToolbar({ meta, slides, base, id, again, fileName }: {
  meta: Meta; slides: Slide[]; base: string; id: string; again: string; fileName: string;
}) {
  const [busy, setBusy] = useState(false);
  const pptx = async () => {
    setBusy(true);
    try {
      const { downloadPptx } = await import("@/lib/report-pptx");
      await downloadPptx(meta, slides, `${fileName}.pptx`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <Link href={base} className={btn}>← Relatórios</Link>
      <Link href={`${base}?${again}`} className={btn} title="Abre o gerador com o mesmo pedido, para gerar com os números de hoje">Gerar de novo</Link>
      <span className="flex-1" />
      <Link href={`${base}/r/${id}/apresentacao`} className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-ink">▶ Apresentar</Link>
      <Link href={`${base}/r/${id}/editar`} className={btn}>✎ Editar capa e próximos passos</Link>
      <button type="button" onClick={() => window.print()} className={btn}>Baixar PDF</button>
      <button type="button" onClick={pptx} disabled={busy} className={btn}>{busy ? "Gerando…" : "Baixar PowerPoint"}</button>
      <CanvaButton meta={meta} slides={slides} fileName={fileName} />
    </div>
  );
}
