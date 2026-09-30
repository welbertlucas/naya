"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { createAta } from "@/app/c/[slug]/relatorios/atas/actions";
import { MeetingMinutesField } from "@/components/meeting-minutes-field";
import { buttonClass, inputClass } from "@/components/ui";
import { MEETING_MINUTES_TEMPLATE } from "@/lib/meeting-minutes";

function SubmitButton() {
  const { pending } = useFormStatus();
  return <button disabled={pending} className={buttonClass}>{pending ? "Criando…" : "Criar ata"}</button>;
}

// Cria uma ata nova, independente de relatório: título + o corpo da ata (com o botão de organizar com IA).
export function NewAtaForm({ slug }: { slug: string }) {
  const [content, setContent] = useState(MEETING_MINUTES_TEMPLATE);
  return (
    <form action={createAta} className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={slug} />
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Título</span>
        <input name="titulo" maxLength={120} placeholder="Reunião de 30/09" className={inputClass} />
      </label>
      <MeetingMinutesField slug={slug} value={content} onChange={setContent} />
      <div><SubmitButton /></div>
    </form>
  );
}
