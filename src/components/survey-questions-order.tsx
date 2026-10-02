"use client";

import { useState } from "react";
import { reorderQuestions } from "@/app/c/[slug]/nps/pesquisas/actions";
import { DragHandleIcon } from "@/components/ui";

type Item = { id: string };

// Lista arrastável das perguntas: a ordem visual é a ordem que o cliente vê na pesquisa. Mesmo padrão de
// arrastar-e-soltar já usado no menu de atendimento (MenuItemsOrder). O formulário de cada pergunta é
// renderizado no servidor e passado como children (nunca como função — função não atravessa a fronteira
// servidor/cliente; essa era exatamente a causa do "Functions cannot be passed directly to Client Components").
export function SurveyQuestionsOrder<T extends Item>({ slug, surveyId, items, children }: { slug: string; surveyId: string; items: T[]; children: React.ReactNode[] }) {
  const [order, setOrder] = useState(items.map((item, i) => ({ item, node: children[i] })));
  const [dragId, setDragId] = useState<string | null>(null);

  const move = (overId: string) => {
    if (!dragId || dragId === overId) return;
    setOrder((cur) => {
      const from = cur.findIndex((m) => m.item.id === dragId), to = cur.findIndex((m) => m.item.id === overId);
      if (from === -1 || to === -1) return cur;
      const next = [...cur];
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  };

  return (
    <>
      {order.map(({ item, node }, i) => (
        <div
          key={item.id}
          draggable
          onDragStart={() => setDragId(item.id)}
          onDragOver={(e) => { e.preventDefault(); move(item.id); }}
          onDragEnd={() => { setDragId(null); void reorderQuestions(slug, surveyId, order.map((x) => x.item.id)); }}
          className="flex items-start gap-2"
        >
          <span className="flex shrink-0 cursor-grab items-center gap-1.5 pt-3 text-muted active:cursor-grabbing" title="Arraste para mudar a ordem">
            <DragHandleIcon /> <span className="text-xs tabular-nums">{i + 1}º</span>
          </span>
          <div className={`min-w-0 flex-1 ${dragId === item.id ? "opacity-40" : ""}`}>{node}</div>
        </div>
      ))}
    </>
  );
}
