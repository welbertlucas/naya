"use client";

import { useRef, useState } from "react";
import { saveConfirmacaoText } from "@/app/c/[slug]/maquinas/actions";
import { buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { CONFIRMACAO_MAX_CHARS, CONFIRMACAO_VARS, confirmacaoPreview, hasNumberedOptions } from "@/lib/confirmacao-chat-rules";

// Mensagem de confirmação de agendamento, editada só na página da máquina "Confirmação 24h antes" (M3): botões para inserir os dados do cliente e do agendamento sem digitar chaves, prévia com dados de exemplo, aviso quando o texto não mostra as opções
// 1, 2 e 3 e "Restaurar texto padrão". A empresa não vai no formulário: a ação a decide pela sessão; o id da máquina é conferido contra ela.
export function ConfirmacaoMessageField({ slug, id, text, back }: { slug: string; id: string; text: string; back?: string }) {
  const [value, setValue] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);

  function insert(key: string) {
    const el = ref.current;
    const at = el ? [el.selectionStart, el.selectionEnd] : [value.length, value.length];
    const token = `${at[0] > 0 && !/\s/.test(value[at[0] - 1]) ? " " : ""}{${key}}`;
    setValue((v) => v.slice(0, at[0]) + token + v.slice(at[1]));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at[0] + token.length, at[0] + token.length); });
  }
  const numbered = hasNumberedOptions(value);

  return (
    <form action={saveConfirmacaoText} className="flex flex-col gap-3" data-confirmacao-field>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={id} />
      {back && <input type="hidden" name="back" value={back} />}
      <label className="flex flex-col gap-1 text-xs text-muted">Mensagem
        <textarea ref={ref} name="text" rows={9} required maxLength={CONFIRMACAO_MAX_CHARS} value={value} onChange={(e) => setValue(e.target.value)} className={inputClass} />
      </label>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted">Inserir:</span>
        {Object.entries(CONFIRMACAO_VARS).map(([k, v]) => (
          <button key={k} type="button" onClick={() => insert(k)} className="rounded-full border border-line px-2.5 py-1 hover:border-accent hover:text-accent">{v.label}</button>
        ))}
      </div>
      <p data-numbered={numbered ? "sim" : "nao"} className={`text-xs ${numbered ? "text-muted" : "text-warn"}`}>
        {numbered
          ? "As opções 1, 2 e 3 estão na mensagem: o cliente pode responder só com o número (1 confirma; 2 e 3 abrem o reagendamento e o cancelamento, que ainda pedem confirmação)."
          : "Sem as opções numeradas (uma por linha: “1. Confirmar agendamento”, “2. Reagendar”, “3. Cancelar”), o cliente só poderá responder por texto, como “Confirmo”."}
      </p>
      <div className="rounded-lg border border-dashed border-line bg-ground p-3 text-sm">
        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted">Como o cliente vai ver (exemplo)</span>
        <p className="whitespace-pre-wrap">{confirmacaoPreview(value) || "…"}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={buttonClass}>Salvar mensagem</button>
        <button name="restore" value="1" formNoValidate className={ghostButtonClass}>Restaurar texto padrão</button>
      </div>
    </form>
  );
}
