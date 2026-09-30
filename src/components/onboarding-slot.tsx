import Link from "next/link";
import type { Client } from "@/lib/data";
import { getOnboarding } from "@/lib/onboarding";

// Atalho no menu lateral: "Primeiros passos 5/9". Some quando tudo está feito.
export async function OnboardingSlot({ client }: { client: Client }) {
  const o = await getOnboarding(client);
  if (o.done >= o.total) return null;
  return (
    <Link href={`/c/${client.slug}/primeiros-passos`} className="flex flex-col gap-1.5 rounded-xl border border-[#2c313b] bg-side-hover px-3 py-2.5 text-sm text-white hover:border-[#a48bff]">
      <span className="flex items-center justify-between"><span>🚀 Primeiros passos</span><b className="rounded-full bg-[#a48bff]/25 px-2 text-xs">{o.done}/{o.total}</b></span>
      <span className="h-1.5 overflow-hidden rounded-full bg-white/10"><span className="block h-full rounded-full bg-[#a48bff]" style={{ width: `${(o.done / o.total) * 100}%` }} /></span>
    </Link>
  );
}
