"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { updateAta } from "@/app/c/[slug]/relatorios/atas/actions";
import { MeetingMinutesField } from "@/components/meeting-minutes-field";
import { buttonClass, ghostButtonClass, inputClass } from "@/components/ui";

const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

// Tela de uma ata: editar (com registro de quem editou e quando), baixar em PDF (impressão do navegador) ou Word.
export function AtaEditor({ slug, id, base, initialTitle, initialContent, createdByName, createdAt, updatedByName, updatedAt }: {
  slug: string; id: string; base: string; initialTitle: string; initialContent: string;
  createdByName: string | null; createdAt: string; updatedByName: string | null; updatedAt: string | null;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [content, setContent] = useState(initialContent);
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const [status, setStatus] = useState("");
  const [wordBusy, setWordBusy] = useState(false);

  const touch = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); setStatus(""); };
  const save = () => start(async () => {
    const r = await updateAta(slug, id, title, content);
    setStatus(r.message);
    if (r.ok) setDirty(false);
  });
  const word = async () => {
    setWordBusy(true);
    try {
      const { downloadAtaDocx } = await import("@/lib/ata-docx");
      await downloadAtaDocx(title, content, `ata-${slug}-${id.slice(0, 8)}`);
    } finally {
      setWordBusy(false);
    }
  };
  const meta = `Criada por ${createdByName ?? "—"} em ${when(createdAt)}${updatedAt ? ` · última edição por ${updatedByName ?? "—"} em ${when(updatedAt)}` : ""}.`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Link href={base} className={ghostButtonClass}>← Atas de reunião</Link>
        <span className="flex-1" />
        <span className={`text-xs ${dirty ? "text-warn" : "text-muted"}`} role="status">{pending ? "Salvando…" : dirty ? "Alterações não salvas" : status}</span>
        <button type="button" onClick={() => window.print()} className={ghostButtonClass}>Baixar PDF</button>
        <button type="button" onClick={word} disabled={wordBusy} className={ghostButtonClass}>{wordBusy ? "Gerando…" : "Baixar Word"}</button>
        <button type="button" onClick={save} disabled={pending || !dirty} className={buttonClass}>Salvar</button>
      </div>

      <div className="flex flex-col gap-4 print:hidden">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Título</span>
          <input value={title} onChange={(e) => touch(setTitle)(e.target.value)} maxLength={120} className={inputClass} />
        </label>
        <MeetingMinutesField slug={slug} value={content} onChange={touch(setContent)} />
        <p className="text-xs text-muted">{meta}</p>
      </div>

      {/* Só aparece na impressão/PDF: a ata como documento, sem os controles de edição. */}
      <article className="hidden print:block">
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-xs text-muted">{meta}</p>
        <p className="whitespace-pre-wrap text-sm leading-relaxed">{content}</p>
      </article>
    </div>
  );
}
