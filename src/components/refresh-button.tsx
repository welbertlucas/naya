"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { RefreshIcon } from "@/components/ui";

// Atualiza a tela com os dados mais recentes, sem recarregar a página inteira (perde menos o lugar da rolagem).
// "compact": só o ícone, num botão pequeno e redondo (para ficar ao lado de um título, por exemplo).
export function RefreshButton({ label = "Atualizar", compact = false }: { label?: string; compact?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (compact) {
    return (
      <button type="button" onClick={() => start(() => router.refresh())} disabled={pending} title={pending ? "Atualizando…" : label}
        className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-ground hover:text-ink disabled:opacity-60">
        <RefreshIcon spinning={pending} size={15} />
      </button>
    );
  }
  return (
    <button type="button" onClick={() => start(() => router.refresh())} disabled={pending}
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:border-accent hover:text-accent disabled:opacity-60">
      <RefreshIcon spinning={pending} /> {pending ? "Atualizando…" : label}
    </button>
  );
}
