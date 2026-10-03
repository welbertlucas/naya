import Link from "next/link";
import { notFound } from "next/navigation";
import { setRewardStatus, toggleReferrer, updateReferrerCode } from "../actions";
import { ColumnChart } from "@/components/charts";
import { CopyButton } from "@/components/copy-button";
import { Card, Notice } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { formatInt } from "@/lib/format";
import { whatsappNumber } from "@/lib/nps";
import { dayStart } from "@/lib/period";
import { portalLink, referralLink, STATUS } from "@/lib/referrals";
import { monthLabel } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—");

// Tudo de um indicador: link, painel pessoal, mês a mês, cada indicação e os prêmios.
export default async function ReferrerPage({ params, searchParams }: PageProps<"/c/[slug]/campanhas/indicacoes/[id]">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const { data: ref } = await supabase.from("referrers").select("id, code, active, portal_token, invited_at, created_at, contact_id, contacts:contacts!referrers_contact_id_fkey(name, phone), referral_programs:referral_programs!referrers_program_id_fkey(name)").eq("client_id", client.id).eq("id", id).maybeSingle();
  if (!ref) notFound();
  const [{ data: list }, { data: monthly }] = await Promise.all([
    supabase.from("referrals").select("id, status, invalid_reason, source, created_at, scheduled_at, converted_at, referred_contact_id, contacts:contacts!referrals_referred_contact_id_fkey(name)").eq("referrer_id", id).eq("client_id", client.id).order("created_at", { ascending: false }),
    supabase.rpc("referral_monthly", { target: client.id, date_from: dayStart(new Date(), -334).toISOString(), date_to: dayStart(new Date(), 1).toISOString(), referrer: id }),
  ]);
  const ids = (list ?? []).map((r) => r.id);
  const { data: rewards } = ids.length ? await supabase.from("referral_rewards").select("id, beneficiary, description, value, status, expires_on, created_at, redeemed_at, redeemed_by_name, contacts:contacts!referral_rewards_contact_id_fkey(name)").in("referral_id", ids).order("created_at", { ascending: false }) : { data: [] };
  const person = ref.contacts as unknown as { name: string | null; phone: string | null };
  const valid = (list ?? []).filter((r) => r.status !== "invalida");
  const attended = valid.filter((r) => r.status === "compareceu");
  const mine = (rewards ?? []).filter((w) => w.beneficiary === "indicador");
  const months = ((monthly ?? []) as { month: string; referrals: number; attended: number }[]).map((m) => ({ ...m, referrals: Number(m.referrals), attended: Number(m.attended) }));
  const link = referralLink(ref.code), portal = portalLink(ref.portal_token);
  const phone = whatsappNumber(person.phone);
  const msg = `Oi, ${(person.name ?? "").split(" ")[0]}! Aqui você acompanha suas indicações e prêmios: ${portal}\nSeu link para indicar: ${link}`;

  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      <Link href={`/c/${slug}/campanhas/indicacoes`} className="text-sm text-muted hover:text-ink">← Indicações</Link>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold">{person.name ?? "Indicador"}</h1>
          <p className="text-sm text-muted">{(ref.referral_programs as unknown as { name: string } | null)?.name} · indicador desde {day(ref.created_at)}{ref.invited_at ? ` · convite enviado em ${day(ref.invited_at)}` : ""}{ref.active ? "" : " · link desativado"}</p>
        </div>
        <div className="flex gap-2">
          <Link href={`/c/${slug}/contatos/${ref.contact_id}`} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">Perfil do contato</Link>
          <form action={toggleReferrer}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} /><input type="hidden" name="active" value={String(!ref.active)} /><input type="hidden" name="back" value={`campanhas/indicacoes/${id}`} />
            <button className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">{ref.active ? "Desativar link" : "Reativar link"}</button>
          </form>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {[["Indicações", formatInt(valid.length)], ["Agendaram", formatInt(valid.filter((r) => r.status !== "lead").length)], ["Foram atendidos", formatInt(attended.length)],
          ["Prêmios liberados", formatInt(mine.length)], ["Prêmios a entregar", formatInt(mine.filter((w) => w.status === "liberado").length)], ["Convite", ref.invited_at ? "enviado" : "não enviado"]].map(([l, v]) => (
          <div key={l} className="rounded-xl border border-line bg-surface p-4"><span className="text-xs text-muted">{l}</span><div className="font-display text-2xl font-bold tabular-nums">{v}</div></div>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Link de indicação">
          <span className="break-all rounded-lg bg-ground px-3 py-2 font-mono text-sm">{link}</span>
          <div className="flex gap-3"><CopyButton text={link} /></div>
          <form action={updateReferrerCode} className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} />
            <label className="flex flex-col gap-1 text-xs text-muted">Personalizar o código (ex.: {(person.name ?? "CARLA").split(" ")[0].toUpperCase()}-{client.name.split(" ").pop()?.toUpperCase()})
              <input name="code" defaultValue={ref.code} maxLength={30} className="rounded-lg border border-line bg-ground px-3 py-2 font-mono text-sm uppercase" />
            </label>
            <button className="rounded-lg border border-line bg-surface px-3 py-2 text-sm hover:bg-ground">Salvar código</button>
          </form>
        </Card>
        <Card title="Painel pessoal do indicador" note="link secreto, sem senha">
          <p className="text-sm text-muted">Com este link a pessoa acompanha quem chegou pelo link dela, quem foi atendido e os prêmios que já tem.</p>
          <div className="flex flex-wrap gap-3 text-sm">
            <CopyButton text={portal} label="Copiar link do painel" className="rounded-lg border border-line bg-surface px-3 py-1.5 hover:bg-ground" />
            <a href={portal} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-line bg-surface px-3 py-1.5 hover:bg-ground">Ver como a pessoa vê</a>
            {phone && <a href={`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent-ink">Mandar pelo WhatsApp</a>}
          </div>
          <p className="text-xs text-muted">O convite automático também leva esse painel, com a variável {"{painel_indicacao}"}.</p>
        </Card>
      </div>

      {months.some((m) => m.referrals) && (
        <Card title="Indicações mês a mês" note="últimos 12 meses">
          <ColumnChart unit="mês" labels={months.map((m) => monthLabel(m.month))} series={[{ label: "Indicações", values: months.map((m) => m.referrals), color: "#B9A4FF" }, { label: "Foram atendidos", values: months.map((m) => m.attended), color: "#6B46E5" }]} />
        </Card>
      )}

      <Card title="Quem foi indicado">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="py-2 pr-3 font-medium">Indicado</th><th className="py-2 pr-3 font-medium">Chegou</th><th className="py-2 pr-3 font-medium">Situação</th><th className="py-2 font-medium">Atendido em</th></tr></thead>
            <tbody>
              {(list ?? []).map((r) => {
                const st = STATUS[r.status as keyof typeof STATUS];
                return (
                  <tr key={r.id} className="border-t border-line">
                    <td className="py-2 pr-3"><Link href={`/c/${slug}/contatos/${r.referred_contact_id}`} className="hover:underline">{(r.contacts as unknown as { name: string | null } | null)?.name ?? "Contato"}</Link>{r.source === "manual" && <span className="ml-1 text-xs text-muted">(registrada)</span>}</td>
                    <td className="py-2 pr-3 text-muted">{day(r.created_at)}</td>
                    <td className="py-2 pr-3"><span className={`rounded-full px-2 py-0.5 text-xs ${st.className}`}>{st.label}</span>{r.invalid_reason && <span className="ml-1 text-xs text-muted">({r.invalid_reason})</span>}</td>
                    <td className="py-2 text-muted">{day(r.converted_at)}</td>
                  </tr>
                );
              })}
              {(list ?? []).length === 0 && <tr><td colSpan={4} className="py-4 text-muted">Ninguém indicado ainda.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Prêmios">
        {(rewards ?? []).length ? (
          <ul className="flex flex-col divide-y divide-line text-sm">
            {(rewards ?? []).map((w) => (
              <li key={w.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className={`rounded-full px-2 py-0.5 text-xs ${w.beneficiary === "indicador" ? "bg-ok-soft text-ok" : "bg-accent-soft text-accent-ink"}`}>{w.beneficiary === "indicador" ? "de quem indicou" : `presente de ${(w.contacts as unknown as { name: string | null } | null)?.name ?? "indicado"}`}</span>
                <span>{w.description}</span>
                <span className="text-xs text-muted">{day(w.created_at)}{w.status === "resgatado" ? ` · entregue por ${w.redeemed_by_name ?? "equipe"} em ${day(w.redeemed_at)}` : w.expires_on ? ` · vale até ${day(`${w.expires_on}T12:00:00-03:00`)}` : ""}</span>
                {w.status === "liberado" ? (
                  <form action={setRewardStatus} className="ml-auto"><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={w.id} /><input type="hidden" name="back" value={`campanhas/indicacoes/${id}`} /><button className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accent-ink">Entregue</button></form>
                ) : <span className="ml-auto text-xs text-muted">{w.status}</span>}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Nenhum prêmio ainda.</p>}
      </Card>
    </div>
  );
}
