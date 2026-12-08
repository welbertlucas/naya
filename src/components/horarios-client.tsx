"use client";

import { useState } from "react";
import { buttonClass, inputClass } from "@/components/ui";
import { plural } from "@/lib/format";

// Atalhos do quadro de horários: copiar o horário de um dia para outros. Só preenche os campos da tela (nada é salvo até clicar em "Salvar horários por dia").
const DAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const SOURCES = [1, 2, 3, 4, 5, 6, 0];
const TARGETS: { key: string; label: string; days: number[] }[] = [
  { key: "util", label: "os outros dias de segunda a sexta", days: [1, 2, 3, 4, 5] },
  { key: "fim", label: "sábado e domingo", days: [6, 0] },
  { key: "todos", label: "todos os outros dias", days: [0, 1, 2, 3, 4, 5, 6] },
];

export function HoursCopy({ formId }: { formId: string }) {
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState("util");
  const [done, setDone] = useState("");
  const apply = () => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    const get = (n: string) => form.elements.namedItem(n) as HTMLInputElement | null;
    const src = { open: get(`open_${from}`)?.checked ?? false, a: get(`from_${from}`)?.value ?? "", b: get(`to_${from}`)?.value ?? "", c: get(`bfrom_${from}`)?.value ?? "", d: get(`buntil_${from}`)?.value ?? "" };
    const days = (TARGETS.find((t) => t.key === to)?.days ?? []).filter((d) => d !== from);
    for (const d of days) {
      const set = (n: string, v: string) => { const el = get(`${n}_${d}`); if (el) el.value = v; };
      const open = get(`open_${d}`); if (open) open.checked = src.open;
      set("from", src.a); set("to", src.b); set("bfrom", src.c); set("buntil", src.d);
    }
    setDone(days.length ? `Copiado para ${days.length} ${plural(days.length, "dia", "dias")}. Confira e clique em "Salvar horários por dia".` : "Nada a copiar.");
  };
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-ground p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span>Copiar o horário de</span>
        <select value={from} onChange={(e) => setFrom(Number(e.target.value))} className={inputClass} aria-label="Dia de origem" style={{ width: "auto" }}>{SOURCES.map((d) => <option key={d} value={d}>{DAYS[d]}</option>)}</select>
        <span>para</span>
        <select value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} aria-label="Dias de destino" style={{ width: "auto" }}>{TARGETS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
        <button type="button" onClick={apply} className={buttonClass}>Copiar</button>
      </div>
      {done && <p className="text-xs text-muted" role="status">{done}</p>}
    </div>
  );
}
