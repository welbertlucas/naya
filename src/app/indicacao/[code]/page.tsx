import { notFound } from "next/navigation";
import { joinReferral } from "./actions";
import { brandVars, googleFontsHref } from "@/lib/brand-kit";
import { getBrand } from "@/lib/brand-kit-data";
import { whatsappNumber } from "@/lib/nps";
import { rewardText } from "@/lib/referrals";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata = { title: "Você foi indicado", robots: { index: false } };

const ERR: Record<string, string> = {
  dados: "Preencha seu nome e um WhatsApp válido.",
  aceite: "Para continuar, marque que aceita o contato.",
  link: "Este link de indicação não está mais ativo.",
  proprio: "Este é o seu próprio link: compartilhe com amigos!",
  salvar: "Não foi possível salvar agora. Tente de novo.",
};

// Página que o amigo abre pelo link de indicação: com a marca da empresa, o presente e o cadastro.
export default async function ReferralLanding({ params, searchParams }: PageProps<"/indicacao/[code]">) {
  const { code } = await params;
  const sp = await searchParams;
  const admin = createAdminClient();
  const { data: ref } = await admin.from("referrers")
    .select("client_id, active, contacts:contacts!referrers_contact_id_fkey(name), clients:clients!referrers_client_id_fkey(name, phone), referral_programs:referral_programs!referrers_program_id_fkey(active, name, friend_reward_type, friend_reward_value, friend_reward_description, terms, friend:offerings!referral_programs_friend_reward_offering_id_fkey(name))")
    .eq("code", code.toUpperCase()).maybeSingle();
  if (!ref) notFound();
  const program = ref.referral_programs as unknown as { active: boolean; name: string; friend_reward_type: string | null; friend_reward_value: number | null; friend_reward_description: string | null; terms: string | null; friend: { name: string } | null };
  const company = (ref.clients as unknown as { name: string; phone: string | null }).name;
  const who = ((ref.contacts as unknown as { name: string | null } | null)?.name ?? "Um amigo").split(" ")[0];
  const brand = await getBrand(ref.client_id, true);
  const gift = program.friend_reward_type ? rewardText(program.friend_reward_type, program.friend_reward_value, program.friend?.name ?? null, program.friend_reward_description) : null;
  const fonts = googleFontsHref([brand.fontHeading, brand.fontBody]);
  const wa = whatsappNumber(brand.whatsapp ?? (ref.clients as unknown as { phone: string | null }).phone);
  const active = ref.active && program.active;
  const input = "w-full rounded-xl border border-black/10 bg-white px-4 py-3 text-base";

  return (
    <main className="min-h-screen" style={{ ...brandVars(brand), background: "var(--b-light)", fontFamily: "var(--b-font)", color: "var(--b-dark)" }}>
      { }
      {fonts && <link rel="stylesheet" href={fonts} />}
      <div className="mx-auto flex max-w-md flex-col gap-6 px-5 py-10">
        <header className="flex flex-col items-center gap-3 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {brand.logoUrl ? <img src={brand.logoUrl} alt={company} className="h-14 max-w-56 object-contain" /> : <span className="text-2xl font-bold" style={{ fontFamily: "var(--b-font-h)", color: "var(--b-primary)" }}>{brand.name ?? company}</span>}
        </header>
        {sp.ok ? (
          <section className="flex flex-col gap-3 rounded-3xl bg-white p-6 text-center shadow-sm">
            <span className="text-4xl">🎉</span>
            <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--b-font-h)" }}>Pronto!</h1>
            <p className="opacity-80">A equipe da {company} vai falar com você pelo WhatsApp{gift ? ` para te dar ${gift}` : ""}.</p>
            {wa && <a href={`https://wa.me/${wa}?text=${encodeURIComponent(`Oi! Vim pela indicação de ${who} (código ${code.toUpperCase()}).`)}`} className="rounded-xl px-4 py-3 font-semibold text-white" style={{ background: "var(--b-primary)" }}>Falar agora no WhatsApp</a>}
          </section>
        ) : !active ? (
          <p className="rounded-3xl bg-white p-6 text-center">Este link de indicação não está mais ativo. Fale com a {company} para saber das novidades.</p>
        ) : (
          <section className="flex flex-col gap-5 rounded-3xl bg-white p-6 shadow-sm">
            <div className="flex flex-col gap-2 text-center">
              <p className="text-sm uppercase tracking-widest" style={{ color: "var(--b-primary)" }}>{who} indicou você</p>
              <h1 className="text-3xl font-bold leading-tight" style={{ fontFamily: "var(--b-font-h)" }}>{gift ? `Ganhe ${gift} na ${company}` : `Conheça a ${company}`}</h1>
              {brand.slogan && <p className="opacity-70">{brand.slogan}</p>}
            </div>
            {typeof sp.erro === "string" && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{ERR[sp.erro] ?? "Confira os dados."}</p>}
            <form action={joinReferral} className="flex flex-col gap-3">
              <input type="hidden" name="code" value={code} />
              <input name="site" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
              <label className="flex flex-col gap-1 text-sm">Seu nome<input name="nome" required maxLength={120} autoComplete="name" className={input} /></label>
              <label className="flex flex-col gap-1 text-sm">Seu WhatsApp<input name="whatsapp" required inputMode="tel" autoComplete="tel" placeholder="(11) 99999-9999" className={input} /></label>
              <label className="flex items-start gap-2 text-xs opacity-80"><input type="checkbox" name="aceite" required className="mt-0.5" /> Aceito receber o contato da {company} pelo WhatsApp sobre esta indicação.</label>
              <button className="rounded-xl px-4 py-3 text-base font-semibold text-white" style={{ background: "var(--b-primary)" }}>{gift ? "Quero meu presente" : "Quero conhecer"}</button>
            </form>
            {program.terms && <p className="whitespace-pre-wrap text-xs opacity-60">{program.terms}</p>}
          </section>
        )}
        <p className="text-center text-[11px] opacity-50">Seus dados são usados só pela {company} para este contato.</p>
      </div>
    </main>
  );
}
