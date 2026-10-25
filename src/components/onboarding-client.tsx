"use client";

import { ghostButtonClass } from "@/components/ui";

// Onboarding Inteligente: dois ajudantes de tela que precisam de JavaScript no navegador. Nenhum grava nada: só preenchem ou marcam campos do formulário, e quem salva é o servidor.

// Preenche o campo com um exemplo de resposta. Não apaga o que a pessoa já escreveu: acrescenta depois, numa linha separada.
export function ExampleButtons({ target, examples }: { target: string; examples: { label: string; text: string }[] }) {
  const use = (text: string) => {
    const el = document.getElementById(target) as HTMLTextAreaElement | null;
    if (!el) return;
    el.value = el.value.trim() ? `${el.value.trimEnd()}\n\n${text}` : text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.focus();
  };
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Exemplos de tom">
      <span className="text-xs text-muted">Exemplos (clique para usar e edite à vontade):</span>
      {examples.map((e) => <button key={e.label} type="button" onClick={() => use(e.text)} className={ghostButtonClass}>{e.label}</button>)}
    </div>
  );
}

// Marca ou desmarca todos os itens da revisão que estão ligados a um formulário (atributo form).
export function CheckAll({ formId }: { formId: string }) {
  const set = (on: boolean) => document.querySelectorAll<HTMLInputElement>(`input[type=checkbox][form="${formId}"][name=ids]:not(:disabled)`).forEach((c) => { c.checked = on; });
  return (
    <span className="flex items-center gap-2">
      <button type="button" onClick={() => set(true)} className={ghostButtonClass}>Marcar todos</button>
      <button type="button" onClick={() => set(false)} className={ghostButtonClass}>Desmarcar</button>
    </span>
  );
}
