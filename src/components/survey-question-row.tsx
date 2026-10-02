"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { PencilIcon, Pill } from "@/components/ui";

// Linha compacta de uma pergunta (tipo, obrigatória/opcional, ponto de contato e o texto), como nos
// protótipos do criador de pesquisa. O formulário de edição completo (já existente) só aparece ao clicar no
// lápis — chega pronto do servidor como children, no mesmo padrão usado por SurveyQuestionsOrder.
export function SurveyQuestionRow({
  typeLabel, required, touchpointLabel, text, options = [], editForm, duplicateForm, deleteForm, startOpen = false,
}: {
  typeLabel: string; required: boolean; touchpointLabel?: string | null; text: string; options?: string[];
  editForm: ReactNode; duplicateForm: ReactNode; deleteForm: ReactNode; startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="rounded-xl border border-line">
      <div className="flex items-start gap-2 p-3">
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 flex-col items-start gap-1.5 text-left">
          <span className="flex flex-wrap items-center gap-1.5">
            <Pill tone="muted">{typeLabel.toUpperCase()}</Pill>
            <Pill tone={required ? "brand" : "muted"}>{required ? "Obrigatória" : "Opcional"}</Pill>
            {touchpointLabel && <Pill tone="muted">Ponto de contato: {touchpointLabel}</Pill>}
          </span>
          <span className="truncate text-sm font-medium">{text}</span>
          {options.length > 0 && (
            <span className="flex flex-wrap gap-1">
              {options.map((o) => <span key={o} className="rounded-md border border-line px-1.5 py-0.5 text-[11px] text-muted">{o}</span>)}
            </span>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-0.5 pt-0.5 text-muted">
          <button type="button" onClick={() => setOpen((o) => !o)} title="Editar" className="flex size-7 items-center justify-center rounded-lg hover:bg-ground hover:text-ink"><PencilIcon /></button>
          {duplicateForm}
          {deleteForm}
        </div>
      </div>
      {open && <div className="border-t border-line p-3">{editForm}</div>}
    </div>
  );
}
