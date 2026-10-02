"use client";

import { useRef, useState } from "react";
import { saveAutomationText } from "@/app/c/[slug]/automacoes/actions";
import { AUTOMATION_VARS } from "@/lib/automacoes-rules";
import { buttonClass, inputClass } from "@/components/ui";

// Mensagem de uma automação: botões para inserir os dados do cliente no lugar do cursor (sem digitar chaves),
// prévia com dados de exemplo e aviso quando falta o link da pesquisa (NPS).
export function AutomationTextField({ slug, id, kind, text, variables, back }: { slug: string; id: string; kind: string; text: string; variables: string[]; back?: string }) {
  const [value, setValue] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);

  function insert(key: string) {
    const el = ref.current;
    const at = el ? [el.selectionStart, el.selectionEnd] : [value.length, value.length];
    // Se o cursor está colado numa palavra, põe um espaço antes (senão sai "atendimento.{link}").
    const token = `${at[0] > 0 && !/\s/.test(value[at[0] - 1]) ? " " : ""}{${key}}`;
    setValue((v) => v.slice(0, at[0]) + token + v.slice(at[1]));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at[0] + token.length, at[0] + token.length); });
  }
  const preview = value.replace(/\{([a-z_]+)\}/g, (whole, k: string) => AUTOMATION_VARS[k]?.example ?? whole);
  const missingLink = kind === "nps" && !value.includes("{link}");

  return (
    <form action={saveAutomationText} className="flex flex-col gap-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={id} />
      {back && <input type="hidden" name="back" value={back} />}
      <label className="flex flex-col gap-1 text-xs text-muted">Mensagem
        <textarea ref={ref} name="text" rows={4} required value={value} onChange={(e) => setValue(e.target.value)} className={inputClass} />
      </label>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted">Inserir:</span>
        {variables.filter((k) => AUTOMATION_VARS[k]).map((k) => (
          <button key={k} type="button" onClick={() => insert(k)} className="rounded-full border border-line px-2.5 py-1 hover:border-accent hover:text-accent">{AUTOMATION_VARS[k].label}</button>
        ))}
      </div>
      {kind === "nps" && (
        <p className={`text-xs ${missingLink ? "text-warn" : "text-muted"}`}>
          {missingLink
            ? "Falta o link da pesquisa. Sem ele, o cliente não consegue responder: clique em “Inserir: Link da pesquisa” ou a Naya acrescenta no final ao salvar."
            : "O link da pesquisa já está na mensagem. Cada cliente recebe o próprio link."}
        </p>
      )}
      <div className="rounded-lg border border-dashed border-line bg-ground p-3 text-sm">
        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted">Como o cliente vai ver (exemplo)</span>
        <p className="whitespace-pre-wrap">{preview || "…"}</p>
      </div>
      <button className={`${buttonClass} self-start`}>Salvar mensagem</button>
    </form>
  );
}
