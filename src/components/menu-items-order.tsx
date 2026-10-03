"use client";

import { useState } from "react";
import { reorderMenuItems } from "@/app/c/[slug]/configuracoes/actions";
import { DragHandleIcon, inputClass } from "@/components/ui";

type Item = { id: string; label: string; answer: string };

// Lista arrastável das opções próprias do menu: o número mostrado ao cliente é a posição nesta lista.
// Os campos de texto continuam ligados aos formulários ocultos (por "form"), só a ordem visual muda aqui.
export function MenuItemsOrder({ slug, items }: { slug: string; items: Item[] }) {
  const [order, setOrder] = useState(items);
  const [dragId, setDragId] = useState<string | null>(null);

  const move = (overId: string) => {
    if (!dragId || dragId === overId) return;
    setOrder((cur) => {
      const from = cur.findIndex((m) => m.id === dragId), to = cur.findIndex((m) => m.id === overId);
      if (from === -1 || to === -1) return cur;
      const next = [...cur];
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  };

  return (
    <>
      {order.map((m, i) => (
        <div
          key={m.id}
          draggable
          onDragStart={() => setDragId(m.id)}
          onDragOver={(e) => { e.preventDefault(); move(m.id); }}
          onDragEnd={() => { setDragId(null); void reorderMenuItems(slug, order.map((x) => x.id)); }}
          className={`flex flex-col gap-1.5 border-t border-line pt-2 sm:flex-row sm:items-start ${dragId === m.id ? "opacity-40" : ""}`}
        >
          <span className="flex shrink-0 cursor-grab items-center gap-1.5 pt-2 text-muted active:cursor-grabbing sm:pt-2.5" title="Arraste para mudar a ordem">
            <DragHandleIcon /> <span className="text-xs tabular-nums">{i + 1}º</span>
          </span>
          <input form={`menu-${m.id}`} name="label" defaultValue={m.label} maxLength={60} required autoComplete="off" className={`${inputClass} sm:w-48`} />
          <textarea form={`menu-${m.id}`} name="answer" defaultValue={m.answer} maxLength={2000} required rows={2} className={`${inputClass} flex-1`} />
          <span className="flex gap-2">
            <button form={`menu-${m.id}`} className="rounded-lg border border-line bg-surface px-3 py-2 text-xs hover:bg-ground">Salvar</button>
            <button form={`menu-del-${m.id}`} className="rounded-lg px-2 py-2 text-xs text-muted hover:text-bad">Remover</button>
          </span>
        </div>
      ))}
    </>
  );
}
