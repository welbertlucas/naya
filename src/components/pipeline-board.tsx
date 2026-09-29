"use client";

import { useState, useTransition } from "react";
import { setContactTemperature, setPipelineStage } from "@/app/c/[slug]/actions";
import { NpsBadge } from "@/components/nps-badge";
import { CHANNEL_LABEL } from "@/lib/channels";
import { formatDay, formatInt } from "@/lib/format";

export type PipelineCard = { id: string; name: string | null; channel: string; temperature: "quente" | "morno" | "frio"; nps_score: number | null; last_activity: string | null; visits: number };
export type PipelineColumn = { key: string; label: string; count: number; rows: PipelineCard[] };

const TEMP: Record<string, string> = { quente: "bg-bad-soft text-bad", morno: "bg-warn-soft text-warn", frio: "bg-accent-soft text-accent-ink" };

// Pipeline com arrastar-e-soltar entre colunas (a Naya também move sozinha; isso é só para a equipe corrigir na hora).
export function PipelineBoard({ slug, columns: initial, canEdit }: { slug: string; columns: PipelineColumn[]; canEdit: boolean }) {
  const [columns, setColumns] = useState(initial);
  const [dragging, setDragging] = useState<string | null>(null);
  const [, start] = useTransition();

  const move = (id: string, from: string, to: string) => {
    if (from === to) return;
    const prev = columns;
    setColumns((cols) => {
      const card = cols.find((c) => c.key === from)?.rows.find((r) => r.id === id);
      if (!card) return cols;
      return cols.map((c) => c.key === from ? { ...c, rows: c.rows.filter((r) => r.id !== id), count: c.count - 1 }
        : c.key === to ? { ...c, rows: [card, ...c.rows], count: c.count + 1 } : c);
    });
    start(async () => { const r = await setPipelineStage(slug, id, to); if (!r.ok) setColumns(prev); });
  };
  const setTemp = (columnKey: string, id: string, temperature: PipelineCard["temperature"]) => {
    const prev = columns;
    setColumns((cols) => cols.map((c) => c.key === columnKey ? { ...c, rows: c.rows.map((r) => r.id === id ? { ...r, temperature } : r) } : c));
    start(async () => { const r = await setContactTemperature(slug, id, temperature); if (!r.ok) setColumns(prev); });
  };

  return (
    <div className="grid grid-flow-col auto-cols-[minmax(240px,1fr)] gap-3 overflow-x-auto pb-2">
      {columns.map((c) => (
        <section key={c.key} onDragOver={(e) => canEdit && e.preventDefault()} onDrop={(e) => { if (!canEdit) return; e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); if (dragging) move(id, dragging, c.key); setDragging(null); }}
          className={`flex flex-col gap-2 rounded-xl border p-3 ${dragging && dragging !== c.key ? "border-accent/50 bg-accent-soft/30" : "border-line bg-surface"}`}>
          <h2 className="flex justify-between text-sm font-semibold">{c.label} <span className="font-normal text-muted">{formatInt(c.count)}</span></h2>
          {c.rows.map((r) => (
            <details key={r.id} draggable={canEdit} onDragStart={(e) => { e.dataTransfer.setData("text/plain", r.id); setDragging(c.key); }} onDragEnd={() => setDragging(null)}
              className={`rounded-lg border border-line bg-ground p-2.5 ${canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">{r.name ?? "Sem nome"}</span>
                <span className="flex shrink-0 gap-1">
                  <NpsBadge score={r.nps_score} compact />
                  <span className={`rounded-full px-1.5 text-[11px] ${TEMP[r.temperature]}`}>{r.temperature}</span>
                </span>
              </summary>
              <div className="mt-1.5 flex flex-col gap-1.5">
                <span className="text-xs text-muted">
                  {CHANNEL_LABEL[r.channel] ?? "—"} · {r.last_activity ? formatDay(r.last_activity) : "—"}
                  {r.visits > 0 && ` · ${formatInt(r.visits)} visita(s)`}
                </span>
                {canEdit && (
                  <label className="flex items-center gap-1.5 text-xs">
                    Temperatura:
                    <select value={r.temperature} onChange={(e) => setTemp(c.key, r.id, e.target.value as PipelineCard["temperature"])} className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-xs">
                      <option value="quente">Quente</option><option value="morno">Morno</option><option value="frio">Frio</option>
                    </select>
                  </label>
                )}
                <a href={`/c/${slug}/contatos/${r.id}`} className="text-xs text-accent hover:underline">Abrir cadastro completo →</a>
              </div>
            </details>
          ))}
          {c.count > c.rows.length && <span className="text-xs text-muted">e mais {formatInt(c.count - c.rows.length)}</span>}
        </section>
      ))}
    </div>
  );
}
