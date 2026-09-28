"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { runBrainExam } from "@/app/c/[slug]/cerebro/actions";
import { buttonClass, inputClass } from "@/components/ui";

// Botão da Prova do Cérebro: escolhe a IA (entre as que têm chave) e roda. Leva de 20 segundos a 1 minuto.
export function ExamRunner({ slug, providers, current }: { slug: string; providers: { key: string; label: string }[]; current: string | null }) {
  const router = useRouter();
  const [provider, setProvider] = useState(providers.some((p) => p.key === current) ? current! : providers[0]?.key ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!providers.length) return <p className="text-sm text-muted">Nenhuma IA com chave ainda. Cole uma chave em Configurações → IA para rodar a prova.</p>;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {providers.length > 1 && (
          <select value={provider} onChange={(e) => setProvider(e.target.value)} aria-label="IA da prova" className={`${inputClass} w-auto`}>
            {providers.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        )}
        <button type="button" disabled={pending} className={buttonClass} onClick={() => start(async () => {
          setError(null);
          const r = await runBrainExam({ slug, provider }).catch(() => ({ error: "A prova demorou demais ou falhou. Tente de novo." }) as { id?: string; error?: string });
          if (r.error) setError(r.error);
          else router.push(`/c/${slug}/cerebro/prova${r.id ? `?rodada=${r.id}` : ""}`);
          router.refresh();
        })}>{pending ? "Rodando a prova… (até 1 minuto)" : "Rodar a prova"}</button>
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}
    </div>
  );
}
