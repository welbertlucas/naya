"use client";

import { useRef, useState } from "react";

// Caixa de texto com botões de variáveis: clicar insere {variavel} onde está o cursor,
// e a prévia mostra como a mensagem chega para um contato de exemplo.
export function TemplateEditor({
  name, defaultValue, variables, example, rows = 4,
}: {
  name: string;
  defaultValue?: string;
  variables: { key: string; label: string }[];
  example: Record<string, string>;
  rows?: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(defaultValue ?? "");

  const insert = (key: string) => {
    const el = ref.current;
    const token = `{${key}}`;
    if (!el) return setText((t) => t + token);
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + token + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const preview = text.replace(/\{([a-z_]+)\}/g, (w, k: string) => example[k] ?? w);

  return (
    <div className="flex flex-col gap-2">
      <textarea
        ref={ref}
        name={name}
        rows={rows}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="rounded-lg border border-line bg-ground px-3 py-2 text-sm text-ink"
        aria-label="Texto da mensagem"
      />
      <div className="flex flex-wrap gap-1.5" aria-label="Inserir variável">
        {variables.map((v) => (
          <button key={v.key} type="button" title={v.label} onClick={() => insert(v.key)} className="rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-accent-ink hover:bg-accent-soft">
            {`{${v.key}}`}
          </button>
        ))}
      </div>
      <div className="rounded-lg bg-accent-soft px-3 py-2 text-sm">
        <span className="block text-xs font-semibold text-accent-ink">Prévia</span>
        {preview || <span className="text-muted">Escreva a mensagem acima.</span>}
      </div>
    </div>
  );
}

// Escolher um modelo preenche a mensagem (e ela continua editável).
export function TemplatePicker({
  templates, variables, example, defaultValue,
}: {
  templates: { id: string; name: string; body: string }[];
  variables: { key: string; label: string }[];
  example: Record<string, string>;
  defaultValue: string;
}) {
  const [body, setBody] = useState(defaultValue);
  const [version, setVersion] = useState(0);
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-xs text-muted">
        Modelo
        <select
          className="rounded-lg border border-line bg-ground px-2.5 py-2 text-sm text-ink"
          defaultValue=""
          onChange={(e) => {
            const t = templates.find((x) => x.id === e.target.value);
            if (t) {
              setBody(t.body);
              setVersion((v) => v + 1);
            }
          }}
        >
          <option value="">Mensagem sugerida para esta lista</option>
          {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <TemplateEditor key={version} name="message" defaultValue={body} variables={variables} example={example} rows={3} />
    </div>
  );
}
