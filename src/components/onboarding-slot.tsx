import Link from "next/link";
import type { Client } from "@/lib/data";
import { getOnboarding } from "@/lib/onboarding";

// Atalho no menu lateral: "Primeiros passos 5/9". Some quando tudo está feito.
export async function OnboardingSlot({ client }: { client: Client }) {
  const o = await getOnboarding(client);
  if (o.done >= o.total) return null;
  return (
    <Link href={`/c/${client.slug}/primeiros-passos`} className="flex flex-col gap-1.5 rounded-xl border border-side-line bg-side-hover px-3 py-2.5 text-sm text-side-ink hover:border-side-icon">
      <span className="flex items-center justify-between">
        <span className="flex items-center gap-1.5">
          <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 10.5 8 14.5 16 5.5" /></svg>
          Primeiros passos
        </span>
        <b className="rounded-full bg-side-active px-2 text-xs text-side-ink">{o.done}/{o.total}</b>
      </span>
      <span className="h-1.5 overflow-hidden rounded-full bg-side-active"><span className="block h-full rounded-full bg-side-icon" style={{ width: `${(o.done / o.total) * 100}%` }} /></span>
    </Link>
  );
}
