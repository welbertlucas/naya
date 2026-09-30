"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { RefreshIcon } from "@/components/ui";

// Atualiza a tela com os dados mais recentes, sem recarregar a página inteira (perde menos o lugar da rolagem).
export function RefreshButton({ label = "Atualizar" }: { label?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" onClick={() => start(() => router.refresh())} disabled={pending}
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:border-accent hover:text-accent disabled:opacity-60">
      <RefreshIcon spinning={pending} /> {pending ? "Atualizando…" : label}
    </button>
  );
}
