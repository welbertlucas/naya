"use client";

import { useState } from "react";

// Copia um texto (ex.: link de indicação) e avisa por 2 segundos.
export function CopyButton({ text, label = "Copiar link", className = "text-xs text-accent hover:underline" }: { text: string; label?: string; className?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className={className} onClick={async () => { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 2000); }}>
      {ok ? "Copiado!" : label}
    </button>
  );
}
