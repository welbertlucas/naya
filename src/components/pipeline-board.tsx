"use client";

import { useState, useTransition } from "react";
import { loadPipelineStage, setContactTemperature, setPipelineStage } from "@/app/c/[slug]/actions";
import { NpsBadge } from "@/components/nps-badge";
import { channelName } from "@/lib/channels";
import { formatDay, formatInt, plural } from "@/lib/format";

export type PipelineCard = { id: string; name: string | null; channel: string; temperature: "quente" | "morno" | "frio"; nps_score: number | null; last_activity: string | null; visits: number };
export type PipelineColumn = { key: string; label: string; count: number; rows: PipelineCard[] };

// Temperatura: bolinha + nome (na segunda linha do cartão, onde há espaço).
const DOT: Record<string, string> = { quente: "bg-bad", morno: "bg-warn", frio: "bg-accent" };

// Sombra nas pontas da lista quando há mais conteúdo para rolar (só aparece enquanto ainda dá para rolar naquele lado).
const SCROLL_HINT = {
  background: [
    "linear-gradient(var(--color-surface) 30%, transparent) center top",
    "linear-gradient(transparent, var(--color-surface) 70%) center bottom",
    "radial-gradient(farthest-side at 50% 0, rgb(0 0 0 / 0.18), transparent) center top",
    "radial-gradient(farthest-side at 50% 100%, rgb(0 0 0 / 0.18), transparent) center bottom",
  ].join(", "),
  backgroundRepeat: "no-repeat",
  backgroundSize: "100% 28px, 100% 28px, 100% 10px, 100% 10px",
  backgroundAttachment: "local, local, scroll, scroll",
} as const;

// Pipeline com arrastar-e-soltar entre colunas (a Naya também move sozinha; isso é só para a equipe corrigir na hora).
// Cada coluna começa com os primeiros contatos e rola por dentro; "Carregar mais" busca a próxima página no servidor.
export function PipelineBoard({ slug, columns: initial, canEdit }: { slug: string; columns: PipelineColumn[]; canEdit: boolean }) {
  const [columns, setColumns] = useState(initial);
  const [dragging, setDragging] = useState<string | null>(null);
  const [movedIn, setMovedIn] = useState<Set<string>>(new Set()); // chegaram por arrastar: não contam na posição da próxima página
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [, start] = useTransition();

  const move = (id: string, from: string, to: string) => {
    if (from === to) return;
    const prev = columns, prevMoved = movedIn;
    setColumns((cols) => {
      const card = cols.find((c) => c.key === from)?.rows.find((r) => r.id === id);
      if (!card) return cols;
      return cols.map((c) => c.key === from ? { ...c, rows: c.rows.filter((r) => r.id !== id), count: c.count - 1 }
        : c.key === to ? { ...c, rows: [card, ...c.rows], count: c.count + 1 } : c);
    });
    setMovedIn((s) => new Set(s).add(id));
    start(async () => { const r = await setPipelineStage(slug, id, to); if (!r.ok) { setColumns(prev); setMovedIn(prevMoved); } });
  };
  const setTemp = (columnKey: string, id: string, temperature: PipelineCard["temperature"]) => {
    const prev = columns;
    setColumns((cols) => cols.map((c) => c.key === columnKey ? { ...c, rows: c.rows.map((r) => r.id === id ? { ...r, temperature } : r) } : c));
    start(async () => { const r = await setContactTemperature(slug, id, temperature); if (!r.ok) setColumns(prev); });
  };
  const loadMore = (c: PipelineColumn) => {
    const offset = c.rows.filter((r) => !movedIn.has(r.id)).length;
    setLoadingKey(c.key);
    setErrors((e) => ({ ...e, [c.key]: "" }));
    start(async () => {
      const r = await loadPipelineStage(slug, c.key, offset);
      setLoadingKey(null);
      if (!r.ok) { setErrors((e) => ({ ...e, [c.key]: r.error })); return; }
      setColumns((cols) => cols.map((col) => {
        if (col.key !== c.key) return col;
        const have = new Set(col.rows.map((x) => x.id));
        return { ...col, rows: [...col.rows, ...r.rows.filter((x) => !have.has(x.id))] };
      }));
    });
  };

  const total = columns.reduce((n, c) => n + c.count, 0);
  return (
    <div className="flex flex-col gap-3">
    {/* Visão do funil num relance: largura de cada etapa proporcional ao número de contatos. */}
    {total > 0 && (
      <div className="flex h-2 overflow-hidden rounded-full bg-ground" role="img" aria-label={columns.map((c) => `${c.label}: ${c.count}`).join(", ")}>
        {columns.map((c, i) => c.count > 0 && <span key={c.key} title={`${c.label}: ${formatInt(c.count)}`} style={{ width: `${(c.count / total) * 100}%`, opacity: 1 - i * 0.14 }} className="bg-accent" />)}
      </div>
    )}
    <div className="grid grid-flow-col auto-cols-[minmax(165px,1fr)] gap-2.5 overflow-x-auto pb-2">
      {columns.map((c) => {
        const remaining = c.count - c.rows.length;
        return (
        <section key={c.key} onDragOver={(e) => canEdit && e.preventDefault()} onDrop={(e) => { if (!canEdit) return; e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); if (dragging) move(id, dragging, c.key); setDragging(null); }}
          className={`flex min-h-0 min-w-0 flex-col gap-1.5 rounded-xl border p-2.5 ${dragging && dragging !== c.key ? "border-accent/50 bg-accent-soft/30" : "border-line bg-surface"}`}>
          <h2 className="flex justify-between text-sm font-semibold">{c.label} <span className="font-normal text-muted">{formatInt(c.count)}</span></h2>
          {/* Rolagem por dentro da coluna (a página não cresce sem fim); a sombra indica que há mais para rolar. */}
          <div style={SCROLL_HINT} className="flex max-h-[calc(100vh-20rem)] min-h-24 flex-col gap-1.5 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
          {c.rows.map((r) => (
            <details key={r.id} draggable={canEdit} onDragStart={(e) => { e.dataTransfer.setData("text/plain", r.id); setDragging(c.key); }} onDragEnd={() => setDragging(null)}
              className={`shrink-0 rounded-lg border border-line bg-ground p-2.5 ${canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}>
              <summary className="flex cursor-pointer list-none flex-col gap-1">
                {/* Nome primeiro, com a largura toda (até duas linhas); NPS e temperatura vão para a linha de baixo. */}
                <span className="line-clamp-2 break-words text-sm font-medium leading-snug" title={r.name ?? undefined}>{r.name ?? "Sem nome"}</span>
                <span className="flex items-center gap-1.5 text-[11px] text-muted">
                  <NpsBadge score={r.nps_score} compact />
                  <span className="flex items-center gap-1" title={`Temperatura: ${r.temperature}`}><span className={`size-2 rounded-full ${DOT[r.temperature]}`} aria-hidden />{r.temperature}</span>
                </span>
              </summary>
              <div className="mt-1.5 flex flex-col gap-1.5">
                <span className="text-xs text-muted">
                  {channelName(r.channel) ?? "—"} · {r.last_activity ? formatDay(r.last_activity) : "—"}
                  {r.visits > 0 && ` · ${formatInt(r.visits)} ${plural(r.visits, "visita", "visitas")}`}
                </span>
                {canEdit && (
                  <label className="flex items-center gap-1.5 text-xs">
                    Temperatura:
                    <select value={r.temperature} onChange={(e) => setTemp(c.key, r.id, e.target.value as PipelineCard["temperature"])} className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-xs">
                      <option value="quente">Quente</option><option value="morno">Morno</option><option value="frio">Frio</option>
                    </select>
                  </label>
                )}
                <a href={`/c/${slug}/contatos/${r.id}`} className="text-xs text-accent hover:underline">Abrir cadastro completo</a>
              </div>
            </details>
          ))}
          {remaining > 0 && (
            <button type="button" onClick={() => loadMore(c)} disabled={loadingKey === c.key}
              className="shrink-0 rounded-lg border border-dashed border-line px-2 py-1.5 text-xs text-accent hover:bg-ground disabled:opacity-60">
              {loadingKey === c.key ? "Carregando…" : `Carregar mais ${formatInt(Math.min(remaining, 20))}${remaining > 20 ? ` · restam ${formatInt(remaining)}` : ""}`}
            </button>
          )}
          {errors[c.key] && <span role="alert" className="text-xs text-bad">{errors[c.key]}</span>}
          </div>
        </section>
        );
      })}
    </div>
    </div>
  );
}
