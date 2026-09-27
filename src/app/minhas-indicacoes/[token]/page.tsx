import { notFound } from "next/navigation";
import { CopyButton } from "@/components/copy-button";
import { brandVars, googleFontsHref } from "@/lib/brand-kit";
import { getBrand } from "@/lib/brand-kit-data";
import { referralLink, rewardText, TRIGGERS } from "@/lib/referrals";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata = { title: "Minhas indicações", robots: { index: false } };

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
// Só o primeiro nome e a inicial do sobrenome de quem foi indicado (privacidade).
const shortName = (n: string | null) => {
  const parts = (n ?? "").trim().split(/\s+/).filter(Boolean);
  return parts.length ? `${parts[0]}${parts[1] ? ` ${parts[1][0]}.` : ""}` : "Amigo";
};
const STAGE: Record<string, { label: string; tone: string }> = {
  lead: { label: "Chegou pelo seu link", tone: "#6D6875" },
  agendou: { label: "Agendou", tone: "#B7791F" },
  compareceu: { label: "Foi atendido ✓", tone: "#1D7A45" },
  invalida: { label: "Não valeu (já era cliente)", tone: "#9CA3AF" },
};
const REWARD: Record<string, string> = { liberado: "Disponível para usar", resgatado: "Já usado", expirado: "Venceu", cancelado: "Cancelado" };

// Painel de quem indica: o link para compartilhar, quem chegou, quem virou cliente e os prêmios.
export default async function ReferrerPortal({ params }: PageProps<"/minhas-indicacoes/[token]">) {
  const { token } = await params;
  if (!/^[a-f0-9]{64}$/.test(token)) notFound();
  const admin = createAdminClient();
  const { data: ref } = await admin.from("referrers")
    .select("id, client_id, code, active, contacts:contacts!referrers_contact_id_fkey(name), clients:clients!referrers_client_id_fkey(name), referral_programs:referral_programs!referrers_program_id_fkey(active, name, reward_type, reward_value, reward_description, trigger, friend_reward_type, friend_reward_value, friend_reward_description, terms, reward:offerings!referral_programs_reward_offering_id_fkey(name), friend:offerings!referral_programs_friend_reward_offering_id_fkey(name))")
    .eq("portal_token", token).maybeSingle();
  if (!ref) notFound();
  const [{ data: referrals }, brand] = await Promise.all([
    admin.from("referrals").select("id, status, created_at, contacts:contacts!referrals_referred_contact_id_fkey(name)").eq("referrer_id", ref.id).order("created_at", { ascending: false }),
    getBrand(ref.client_id, true),
  ]);
  const ids = (referrals ?? []).map((r) => r.id);
  const { data: rewards } = ids.length
    ? await admin.from("referral_rewards").select("description, value, status, expires_on, created_at").in("referral_id", ids).eq("beneficiary", "indicador").order("created_at", { ascending: false })
    : { data: [] };
  const p = ref.referral_programs as unknown as { active: boolean; reward_type: string; reward_value: number | null; reward_description: string | null; trigger: string; friend_reward_type: string | null; friend_reward_value: number | null; friend_reward_description: string | null; terms: string | null; reward: { name: string } | null; friend: { name: string } | null };
  const company = (ref.clients as unknown as { name: string }).name;
  const me = ((ref.contacts as unknown as { name: string | null } | null)?.name ?? "").split(" ")[0];
  const link = referralLink(ref.code);
  const reward = rewardText(p.reward_type, p.reward_value, p.reward?.name ?? null, p.reward_description);
  const gift = p.friend_reward_type ? rewardText(p.friend_reward_type, p.friend_reward_value, p.friend?.name ?? null, p.friend_reward_description) : null;
  const valid = (referrals ?? []).filter((r) => r.status !== "invalida");
  const clients = valid.filter((r) => r.status === "compareceu").length;
  const available = (rewards ?? []).filter((w) => w.status === "liberado");
  const availableValue = available.reduce((s, w) => s + Number(w.value ?? 0), 0);
  const share = `Oi! Conheço a ${company} e acho que você vai gostar.${gift ? ` Pelo meu link você ganha ${gift}:` : " Dá uma olhada:"} ${link}`;
  const fonts = googleFontsHref([brand.fontHeading, brand.fontBody]);
  const card = "flex flex-col gap-3 rounded-3xl bg-white p-5 shadow-sm";

  return (
    <main className="min-h-screen" style={{ ...brandVars(brand), background: "var(--b-light)", fontFamily: "var(--b-font)", color: "var(--b-dark)" }}>
      {fonts && <link rel="stylesheet" href={fonts} />}
      <div className="mx-auto flex max-w-lg flex-col gap-5 px-5 py-8">
        <header className="flex flex-col items-center gap-2 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {brand.logoUrl ? <img src={brand.logoUrl} alt={company} className="h-12 max-w-52 object-contain" /> : <span className="text-xl font-bold" style={{ color: "var(--b-primary)", fontFamily: "var(--b-font-h)" }}>{brand.name ?? company}</span>}
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--b-font-h)" }}>{me ? `${me}, suas indicações` : "Suas indicações"}</h1>
          <p className="text-sm opacity-70">A cada amigo que {TRIGGERS[p.trigger as keyof typeof TRIGGERS].replace("Quando o indicado ", "").replace(/^fizer /, "fizer ")}, você ganha <b>{reward}</b>.</p>
        </header>

        <section className="grid grid-cols-3 gap-2 text-center">
          {[["Indicados", valid.length], ["Foram atendidos", clients], ["Prêmios para usar", available.length]].map(([l, v]) => (
            <div key={l as string} className="rounded-2xl bg-white p-3 shadow-sm"><div className="text-2xl font-bold" style={{ color: "var(--b-primary)" }}>{v}</div><div className="text-[11px] opacity-70">{l}</div></div>
          ))}
        </section>

        <section className={card}>
          <h2 className="font-semibold">Seu link</h2>
          {ref.active && p.active ? (
            <>
              <span className="break-all rounded-xl bg-black/5 px-3 py-2 font-mono text-sm">{link}</span>
              <div className="flex flex-wrap gap-2">
                <a href={`https://wa.me/?text=${encodeURIComponent(share)}`} target="_blank" rel="noopener noreferrer" className="rounded-xl px-4 py-2.5 text-sm font-semibold text-white" style={{ background: "var(--b-primary)" }}>Compartilhar no WhatsApp</a>
                <CopyButton text={link} className="rounded-xl border border-black/10 px-4 py-2.5 text-sm" />
              </div>
              {gift && <p className="text-xs opacity-70">Quem chegar pelo seu link ganha {gift}.</p>}
            </>
          ) : <p className="text-sm opacity-70">O programa de indicação está pausado no momento.</p>}
        </section>

        <section className={card}>
          <h2 className="font-semibold">Seus prêmios</h2>
          {(rewards ?? []).length ? (
            <>
              {availableValue > 0 && <p className="text-sm">Você tem <b>{brl(availableValue)}</b> em prêmios para usar.</p>}
              <ul className="flex flex-col divide-y divide-black/5 text-sm">
                {(rewards ?? []).map((w, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 py-2">
                    <span>🎁 {w.description}<span className="block text-xs opacity-60">desde {day(w.created_at)}{w.expires_on && w.status === "liberado" ? ` · vale até ${day(`${w.expires_on}T12:00:00-03:00`)}` : ""}</span></span>
                    <span className="shrink-0 rounded-full px-2 py-0.5 text-xs" style={{ background: w.status === "liberado" ? "#E7F5EC" : "#F1F1F1", color: w.status === "liberado" ? "#1D7A45" : "#6B7280" }}>{REWARD[w.status] ?? w.status}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs opacity-60">Para usar, é só falar com a equipe da {company}.</p>
            </>
          ) : <p className="text-sm opacity-70">Ainda nenhum prêmio. Assim que um amigo indicado for atendido, ele aparece aqui.</p>}
        </section>

        <section className={card}>
          <h2 className="font-semibold">Quem você indicou</h2>
          {(referrals ?? []).length ? (
            <ul className="flex flex-col divide-y divide-black/5 text-sm">
              {(referrals ?? []).map((r) => {
                const st = STAGE[r.status] ?? STAGE.lead;
                return (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                    <span>{shortName((r.contacts as unknown as { name: string | null } | null)?.name ?? null)}<span className="block text-xs opacity-60">{day(r.created_at)}</span></span>
                    <span className="text-xs font-medium" style={{ color: st.tone }}>{st.label}</span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-sm opacity-70">Ninguém ainda. Compartilhe seu link!</p>}
        </section>

        {p.terms && <p className="whitespace-pre-wrap text-center text-xs opacity-60">{p.terms}</p>}
        <p className="text-center text-[11px] opacity-50">Este painel é só seu: não compartilhe este endereço. Por privacidade, mostramos só o primeiro nome de quem você indicou.</p>
      </div>
    </main>
  );
}
