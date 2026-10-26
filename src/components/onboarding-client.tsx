"use client";

import { useEffect } from "react";
import { ghostButtonClass } from "@/components/ui";
import { parseDraft, planDraft } from "@/lib/onboarding-draft";

// Onboarding Inteligente: dois ajudantes de tela que precisam de JavaScript no navegador. Nenhum grava nada: só preenchem ou marcam campos do formulário, e quem salva é o servidor.

// Preenche o campo com um exemplo de resposta. Não apaga o que a pessoa já escreveu: acrescenta depois, numa linha separada.
export function ExampleButtons({ target, examples, label = "Exemplos (clique para usar e edite à vontade):" }: { target: string; examples: { label: string; text: string }[]; label?: string }) {
  const use = (text: string) => {
    const el = document.getElementById(target) as HTMLTextAreaElement | null;
    if (!el) return;
    el.value = el.value.trim() ? `${el.value.trimEnd()}\n\n${text}` : text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.focus();
  };
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Exemplos de tom">
      <span className="text-xs text-muted">{label}</span>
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

// Guarda o que a pessoa digitou ao salvar a página e, se o salvamento foi recusado ou parcial (a URL traz rascunho=1), devolve o texto ao campo ou o mostra ao lado do texto atual (conflito).
// Nada é enviado ao servidor por aqui: fica só no sessionStorage desta aba, e é apagado na próxima visita normal à página.
export function DraftKeeper({ formId, storageKey }: { formId: string; storageKey: string }) {
  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    const fields = () => [...form.querySelectorAll<HTMLTextAreaElement>("textarea[id^='text_']")];
    const save = () => {
      const changed: Record<string, string> = {};
      for (const t of fields()) if (t.value !== t.defaultValue) changed[t.id.slice(5)] = t.value;
      try { if (Object.keys(changed).length) sessionStorage.setItem(storageKey, JSON.stringify(changed)); else sessionStorage.removeItem(storageKey); } catch { /* sem armazenamento: segue sem rascunho */ }
    };
    form.addEventListener("submit", save, true);
    const params = new URLSearchParams(location.search);
    let stored: Record<string, string> = {};
    try { stored = parseDraft(sessionStorage.getItem(storageKey)); if (params.get("rascunho") !== "1") sessionStorage.removeItem(storageKey); } catch { /* idem */ }
    if (params.get("rascunho") === "1" && Object.keys(stored).length) {
      const current = Object.fromEntries(fields().map((t) => [t.id.slice(5), t.value]));
      const plan = planDraft(stored, current, (params.get("conflitos") ?? "").split(",").filter(Boolean));
      for (const t of fields()) {
        const id = t.id.slice(5);
        if (plan.restore[id] !== undefined) { t.value = plan.restore[id]; t.style.outline = "2px solid var(--color-accent, #6366f1)"; }
        if (plan.beside[id] !== undefined) {
          const box = document.createElement("div");
          box.className = "rounded-md border border-line bg-ground p-2 text-sm";
          const title = document.createElement("b"); title.textContent = "Sua versão (não foi salva):";
          const text = document.createElement("p"); text.className = "whitespace-pre-wrap text-muted"; text.textContent = plan.beside[id];
          const use = document.createElement("button"); use.type = "button"; use.textContent = "Usar minha versão no campo"; use.className = ghostButtonClass;
          use.addEventListener("click", () => { t.value = plan.beside[id]; t.focus(); });
          box.append(title, text, use);
          t.insertAdjacentElement("afterend", box);
        }
      }
      try { sessionStorage.removeItem(storageKey); } catch { /* idem */ }
    }
    return () => form.removeEventListener("submit", save, true);
  }, [formId, storageKey]);
  return null;
}
