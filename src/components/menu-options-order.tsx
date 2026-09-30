"use client";

import { useState } from "react";
import { DragHandleIcon } from "@/components/ui";

type Opt = { key: string; label: string };

// Opções prontas do menu com números: arrastar muda a ordem, que é o número mostrado ao cliente.
export function MenuOptionsOrder({ options, selected }: { options: Opt[]; selected: string[] }) {
  const [order, setOrder] = useState<Opt[]>(() => {
    const byKey = [...selected.filter((k) => options.some((o) => o.key === k)), ...options.map((o) => o.key).filter((k) => !selected.includes(k))];
    return byKey.map((k) => options.find((o) => o.key === k)!);
  });
  const [dragId, setDragId] = useState<string | null>(null);

  const move = (overKey: string) => {
    if (!dragId || dragId === overKey) return;
    setOrder((cur) => {
      const from = cur.findIndex((o) => o.key === dragId), to = cur.findIndex((o) => o.key === overKey);
      if (from === -1 || to === -1) return cur;
      const next = [...cur];
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-1.5">
      {order.map((o) => (
        <label
          key={o.key}
          draggable
          onDragStart={() => setDragId(o.key)}
          onDragOver={(e) => { e.preventDefault(); move(o.key); }}
          onDragEnd={() => setDragId(null)}
          className={`flex cursor-grab items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm active:cursor-grabbing has-[:checked]:border-accent has-[:checked]:bg-accent-soft ${dragId === o.key ? "opacity-40" : ""}`}
        >
          <DragHandleIcon /> <input type="checkbox" name="menu_options" value={o.key} defaultChecked={selected.includes(o.key)} /> {o.label}
        </label>
      ))}
    </div>
  );
}
