import Link from "next/link";
import { addReferrers, inviteReferrers, registerReferral, saveProgram, setRewardStatus, toggleProgram } from "./actions";
import { BarList, ColumnChart, FunnelChart } from "@/components/charts";
import { CopyButton } from "@/components/copy-button";
import { Card, Notice } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { formatInt } from "@/lib/format";
import { dayStart } from "@/lib/period";
import { monthLabel } from "@/lib/reports";
import { DEFAULT_INVITE, FRIEND_TYPES, REWARD_TYPES, referralLink, rewardText, STATUS, TRIGGERS } from "@/lib/referrals";
import { createClient } from "@/lib/supabase/server";

const input = "w-full rounded-lg border border-line bg-ground px-3 py-2 text-sm";
const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
type Program = { id: string; name: string; active: boolean; reward_type: string; reward_value: number | null; reward_offering_id: string | null; reward_description: string | null; friend_reward_type: string | null; friend_reward_value: number | null; friend_reward_offering_id: string | null; friend_reward_description: string | null; trigger: string; max_rewards: number | null; reward_valid_days: number | null; invite_message: string | null; terms: string | null };
type Stat = { referrer_id: string; contact_id: string; name: string; code: string; program: string; referrals: number; scheduled: number; attended: number; conversion: number | null; rewards_released: number; rewards_redeemed: number };
type Summary = { referrers: number; referrals: number; scheduled: number; attended: number; conversion: number | null; rewards_to_deliver: number; rewards_released: number };

function ProgramForm({ slug, p, offerings }: { slug: string; p?: Program; offerings: { id: string; name: string }[] }) {
  const opts = <><option value="">—</option>{offerings.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</>;
  return (
    <form action={saveProgram} className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
      <input type="hidden" name="slug" value={slug} />
      {p && <input type="hidden" name="id" value={p.id} />}
      <label className="flex flex-col gap-1 text-xs text-muted md:col-span-2">Nome do programa<input name="name" defaultValue={p?.name ?? "Indique e ganhe"} className={input} /></label>
      <label className="flex flex-col gap-1 text-xs text-muted md:col-span-2">Quando quem indica ganha
        <select name="trigger" defaultValue={p?.trigger ?? "compareceu"} className={input}>{Object.entries(TRIGGERS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </label>
      <fieldset className="grid grid-cols-1 gap-3 rounded-xl border border-line p-3 md:col-span-2 md:grid-cols-2">
        <legend className="px-1 text-xs font-semibold">Recompensa de quem indica</legend>
        <label className="flex flex-col gap-1 text-xs text-muted">Tipo<select name="reward_type" defaultValue={p?.reward_type ?? "desconto_pct"} className={input}>{Object.entries(REWARD_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
        <label className="flex flex-col gap-1 text-xs text-muted">Valor (%, R$ ou pontos)<input name="reward_value" defaultValue={p?.reward_value ?? ""} inputMode="decimal" className={input} /></label>
        <label className="flex flex-col gap-1 text-xs text-muted">Serviço (se for grátis)<select name="reward_offering_id" defaultValue={p?.reward_offering_id ?? ""} className={input}>{opts}</select></label>
        <label className="flex flex-col gap-1 text-xs text-muted">Descrição (opcional)<input name="reward_description" defaultValue={p?.reward_description ?? ""} placeholder="Ex.: uma massagem de 30 minutos" className={input} /></label>
      </fieldset>
      <fieldset className="grid grid-cols-1 gap-3 rounded-xl border border-line p-3 md:col-span-2 md:grid-cols-2">
        <legend className="px-1 text-xs font-semibold">Presente de quem é indicado (opcional)</legend>
        <label className="flex flex-col gap-1 text-xs text-muted">Tipo<select name="friend_reward_type" defaultValue={p?.friend_reward_type ?? "desconto_pct"} className={input}><option value="">Sem presente</option>{FRIEND_TYPES.map((k) => <option key={k} value={k}>{REWARD_TYPES[k].label}</option>)}</select></label>
        <label className="flex flex-col gap-1 text-xs text-muted">Valor<input name="friend_reward_value" defaultValue={p?.friend_reward_value ?? (p ? "" : "10")} inputMode="decimal" className={input} /></label>
        <label className="flex flex-col gap-1 text-xs text-muted">Serviço (se for grátis)<select name="friend_reward_offering_id" defaultValue={p?.friend_reward_offering_id ?? ""} className={input}>{opts}</select></label>
        <label className="flex flex-col gap-1 text-xs text-muted">Descrição (opcional)<input name="friend_reward_description" defaultValue={p?.friend_reward_description ?? ""} className={input} /></label>
      </fieldset>
      <label className="flex flex-col gap-1 text-xs text-muted">Máximo de recompensas por pessoa<input name="max_rewards" defaultValue={p?.max_rewards ?? ""} inputMode="numeric" placeholder="sem limite" className={input} /></label>
      <label className="flex flex-col gap-1 text-xs text-muted">Recompensa vale por (dias)<input name="reward_valid_days" defaultValue={p?.reward_valid_days ?? "90"} inputMode="numeric" className={input} /></label>
      <span className="hidden xl:block" />
      <span className="hidden xl:block" />
      <label className="flex flex-col gap-1 text-xs text-muted md:col-span-2">Convite que o indicador recebe (use {"{link_indicacao}"}, {"{recompensa}"}, {"{presente_amigo}"})<textarea name="invite_message" rows={3} defaultValue={p?.invite_message ?? DEFAULT_INVITE} className={input} /></label>
      <label className="flex flex-col gap-1 text-xs text-muted md:col-span-2">Regras que aparecem para o indicado (opcional)<textarea name="terms" rows={3} defaultValue={p?.terms ?? ""} placeholder="Ex.: válido para quem ainda não é cliente; não acumula com outras promoções." className={input} /></label>
      <button className="justify-self-start rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink">{p ? "Salvar regras" : "Criar programa"}</button>
    </form>
  );
}

// Indicações (indique e ganhe), como no Motriz: cada cliente ganha um link próprio (link de afiliado).
export default async function ReferralsPage({ params, searchParams }: PageProps<"/c/[slug]/campanhas/indicacoes">) {
  const { slug } = await params;
  const sp = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const manager = true;
  const days = [30, 90, 365].includes(Number(sp.dias)) ? Number(sp.dias) : 0;
  const now = new Date();
  const from = days ? dayStart(now, -(days - 1)).toISOString() : "2000-01-01T00:00:00Z";
  const to = dayStart(now, 1).toISOString();
  const [{ data: programs }, { data: stats }, { data: summary }, { data: recent }, { data: rewards }, { data: offerings }, { data: contacts }] = await Promise.all([
    supabase.from("referral_programs").select("*").eq("client_id", client.id).order("created_at"),
    supabase.rpc("referral_stats", { target: client.id, date_from: from, date_to: to }),
    supabase.rpc("referral_summary", { target: client.id, date_from: from, date_to: to }),
    supabase.from("referrals").select("id, status, invalid_reason, created_at, source, referred_contact_id, contacts:contacts!referrals_referred_contact_id_fkey(name), referrers:referrers!referrals_referrer_id_fkey(code, contacts:contacts!referrers_contact_id_fkey(name))").eq("client_id", client.id).gte("created_at", from).order("created_at", { ascending: false }).limit(30),
    supabase.from("referral_rewards").select("id, beneficiary, description, value, status, expires_on, created_at, contact_id, contacts:contacts!referral_rewards_contact_id_fkey(name)").eq("client_id", client.id).eq("status", "liberado").order("created_at").limit(100),
    supabase.from("offerings").select("id, name").eq("client_id", client.id).eq("active", true).order("name"),
    supabase.from("contacts").select("id, name, phone").eq("client_id", client.id).order("created_at", { ascending: false }).limit(500),
  ]);
  // Mês a mês (no "Tudo", os últimos 12 meses).
  const { data: monthly } = await supabase.rpc("referral_monthly", { target: client.id, date_from: days ? from : dayStart(now, -334).toISOString(), date_to: to });
  const months = ((monthly ?? []) as { month: string; referrals: number; attended: number }[]).map((m) => ({ ...m, referrals: Number(m.referrals), attended: Number(m.attended) }));
  const program = ((programs ?? []) as Program[]).find((p) => p.active) ?? ((programs ?? []) as Program[])[0];
  const rows = ((stats ?? []) as Stat[]).map((r) => ({ ...r, referrals: Number(r.referrals), scheduled: Number(r.scheduled), attended: Number(r.attended), rewards_released: Number(r.rewards_released), rewards_redeemed: Number(r.rewards_redeemed), conversion: r.conversion === null ? null : Number(r.conversion) }));
  const sm = (summary ?? { referrers: 0, referrals: 0, scheduled: 0, attended: 0, conversion: null, rewards_to_deliver: 0, rewards_released: 0 }) as Summary;
  const pct = (v: number | null) => (v === null ? "—" : `${Math.round(Number(v) * 100)}%`);
  const offerName = (id: string | null) => (offerings ?? []).find((o) => o.id === id)?.name ?? null;
  const q = (d: number) => (d ? `?dias=${d}` : "");

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Cada cliente ganha um link próprio (link de afiliado). Quem chega pelo link vira contato com origem “indicação”; quando for atendido, quem indicou ganha a recompensa.</p>
        <div className="flex gap-1 rounded-lg bg-ground p-1 text-sm">
          {[0, 30, 90, 365].map((d) => <Link key={d} href={`/c/${slug}/campanhas/indicacoes${q(d)}`} className={`rounded-md px-3 py-1 ${days === d ? "bg-surface font-semibold shadow-sm" : "text-muted"}`}>{d ? `${d} dias` : "Tudo"}</Link>)}
        </div>
      </div>
      <Notice message={sp.aviso} />

      {!program ? (
        <Card title="Crie seu programa de indicação" note="seus clientes trazem novos clientes">
          <p className="text-sm text-muted">Cada cliente ganha um link próprio. Quem chega pelo link vira contato com origem “indicação”; quando for atendido, quem indicou ganha a recompensa que você definir. Tudo é medido: indicações, agendamentos e atendimentos de cada pessoa.</p>
          {manager ? <ProgramForm slug={slug} offerings={offerings ?? []} /> : <p className="text-sm text-muted">Peça ao dono do negócio para criar o programa.</p>}
        </Card>
      ) : (
        <>
          <section className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-4 text-sm">
            <span className={`size-2.5 rounded-full ${program.active ? "animate-pulse bg-ok" : "bg-muted"}`} />
            <b>{program.name}</b>
            <span className="text-muted">Quem indica ganha <b className="text-ink">{rewardText(program.reward_type, program.reward_value, offerName(program.reward_offering_id), program.reward_description)}</b> {TRIGGERS[program.trigger as keyof typeof TRIGGERS].toLowerCase().replace("quando", "quando")}{program.friend_reward_type ? <> · quem é indicado ganha <b className="text-ink">{rewardText(program.friend_reward_type, program.friend_reward_value, offerName(program.friend_reward_offering_id), program.friend_reward_description)}</b></> : null}</span>
            {manager && (
              <form action={toggleProgram} className="ml-auto"><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={program.id} /><input type="hidden" name="active" value={String(!program.active)} />
                <button className="rounded-lg border border-line px-3 py-1.5 hover:bg-ground">{program.active ? "Pausar" : "Ligar"}</button>
              </form>
            )}
          </section>

          <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              ["Indicadores com link", formatInt(sm.referrers)], ["Indicações", formatInt(sm.referrals)], ["Agendaram", formatInt(sm.scheduled)], ["Foram atendidos", formatInt(sm.attended)],
              ["Conversão", pct(sm.conversion)], ["Recompensas a entregar", formatInt(sm.rewards_to_deliver)],
            ].map(([l, v]) => <div key={l} className="rounded-xl border border-line bg-surface p-4"><span className="text-xs text-muted">{l}</span><div className="font-display text-2xl font-bold tabular-nums">{v}</div></div>)}
          </section>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card title="Do link ao atendimento"><FunnelChart items={[{ label: "Indicações", value: sm.referrals }, { label: "Agendaram", value: sm.scheduled }, { label: "Foram atendidos", value: sm.attended }]} /></Card>
            <Card title="Quem mais trouxe clientes"><BarList items={rows.filter((r) => r.attended > 0).slice(0, 8).map((r) => ({ label: r.name, value: r.attended }))} /></Card>
            {months.length > 1 && (
              <Card title="Indicações por mês">
                <ColumnChart unit="mês" labels={months.map((m) => monthLabel(m.month))} series={[{ label: "Indicações", values: months.map((m) => m.referrals), color: "#B9A4FF" }, { label: "Foram atendidos", values: months.map((m) => m.attended), color: "#6B46E5" }]} />
              </Card>
            )}
          </div>

          {(rewards ?? []).length > 0 && (
            <Card title="Recompensas a entregar" note="marque quando a pessoa usar">
              <ul className="flex flex-col divide-y divide-line text-sm">
                {(rewards ?? []).map((w) => (
                  <li key={w.id} className="flex flex-wrap items-center gap-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${w.beneficiary === "indicador" ? "bg-ok-soft text-ok" : "bg-accent-soft text-accent-ink"}`}>{w.beneficiary === "indicador" ? "indicou" : "foi indicado"}</span>
                    <Link href={`/c/${slug}/contatos/${w.contact_id}`} className="font-medium hover:underline">{(w.contacts as unknown as { name: string | null } | null)?.name ?? "Contato"}</Link>
                    <span>{w.description}</span>
                    <span className="text-xs text-muted">liberada em {day(w.created_at)}{w.expires_on ? ` · vale até ${day(`${w.expires_on}T12:00:00-03:00`)}` : ""}</span>
                    <span className="ml-auto flex gap-2">
                      <form action={setRewardStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={w.id} /><button className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accent-ink">Entregue</button></form>
                      <form action={setRewardStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={w.id} /><input type="hidden" name="status" value="cancelado" /><button className="text-xs text-muted hover:text-bad">Cancelar</button></form>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title="Ranking de indicadores" note={`${rows.length} pessoa(s) com link · clique no nome para ver tudo de cada um`}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="py-2 pr-3 font-medium">Indicador</th><th className="py-2 pr-3 font-medium">Link</th><th className="py-2 pr-3 text-right font-medium">Indicações</th><th className="py-2 pr-3 text-right font-medium">Agendaram</th><th className="py-2 pr-3 text-right font-medium">Atendidos</th><th className="py-2 pr-3 text-right font-medium">Conversão</th><th className="py-2 text-right font-medium">Recompensas</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.referrer_id} className="border-t border-line">
                      <td className="py-2 pr-3"><Link href={`/c/${slug}/campanhas/indicacoes/${r.referrer_id}`} className="font-medium hover:underline">{r.name}</Link></td>
                      <td className="py-2 pr-3"><span className="font-mono text-xs">{r.code}</span> <CopyButton text={referralLink(r.code)} /></td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatInt(r.referrals)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatInt(r.scheduled)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatInt(r.attended)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{pct(r.conversion)}</td>
                      <td className="py-2 text-right tabular-nums">{r.rewards_released}{r.rewards_redeemed ? ` (${r.rewards_redeemed} entregue)` : ""}</td>
                    </tr>
                  ))}
                  {rows.length === 0 && <tr><td colSpan={7} className="py-4 text-muted">Ninguém com link ainda. Adicione indicadores abaixo.</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card title="Adicionar indicadores e convidar">
              <form action={addReferrers} className="flex flex-wrap gap-2">
                <input type="hidden" name="slug" value={slug} /><input type="hidden" name="program" value={program.id} />
                <button name="group" value="promotores" className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-ground">+ Quem deu nota 9 ou 10 no NPS</button>
                <button name="group" value="clientes" className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-ground">+ Todos que já foram atendidos</button>
              </form>
              <form action={addReferrers} className="flex flex-wrap gap-2">
                <input type="hidden" name="slug" value={slug} /><input type="hidden" name="program" value={program.id} />
                <select name="contact" required className={`${input} min-w-0 flex-1`} defaultValue=""><option value="" disabled>Escolha um cliente</option>{(contacts ?? []).map((c) => <option key={c.id} value={c.id}>{c.name ?? c.phone}</option>)}</select>
                <button className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-ground">Adicionar</button>
              </form>
              <form action={inviteReferrers} className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
                <input type="hidden" name="slug" value={slug} /><input type="hidden" name="program" value={program.id} />
                <button className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink">Enviar convite com o link</button>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="only_new" defaultChecked /> Só quem ainda não recebeu</label>
                <span className="w-full text-xs text-muted">Cada um recebe o convite com o próprio link (fila do Radar). Os modelos de mensagem também podem usar {"{link_indicacao}"}.</span>
              </form>
            </Card>
            <Card title="Registrar indicação" note="quando o indicado chegou sem o link">
              <form action={registerReferral} className="flex flex-col gap-2">
                <input type="hidden" name="slug" value={slug} />
                <label className="flex flex-col gap-1 text-xs text-muted">Quem indicou<select name="referrer" required className={input} defaultValue=""><option value="" disabled>Escolha</option>{rows.map((r) => <option key={r.referrer_id} value={r.referrer_id}>{r.name} ({r.code})</option>)}</select></label>
                <label className="flex flex-col gap-1 text-xs text-muted">Quem foi indicado<select name="contact" required className={input} defaultValue=""><option value="" disabled>Escolha</option>{(contacts ?? []).map((c) => <option key={c.id} value={c.id}>{c.name ?? c.phone}</option>)}</select></label>
                <button className="self-start rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-ground">Registrar</button>
              </form>
            </Card>
          </div>

          <Card title="Indicações recentes">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="py-2 pr-3 font-medium">Quando</th><th className="py-2 pr-3 font-medium">Indicado</th><th className="py-2 pr-3 font-medium">Por</th><th className="py-2 font-medium">Situação</th></tr></thead>
                <tbody>
                  {(recent ?? []).map((r) => {
                    const st = STATUS[r.status as keyof typeof STATUS];
                    const by = r.referrers as unknown as { code: string; contacts: { name: string | null } | null } | null;
                    return (
                      <tr key={r.id} className="border-t border-line">
                        <td className="py-2 pr-3 text-muted">{day(r.created_at)}</td>
                        <td className="py-2 pr-3"><Link href={`/c/${slug}/contatos/${r.referred_contact_id}`} className="hover:underline">{(r.contacts as unknown as { name: string | null } | null)?.name ?? "Contato"}</Link>{r.source === "manual" && <span className="ml-1 text-xs text-muted">(registrada)</span>}</td>
                        <td className="py-2 pr-3 text-muted">{by?.contacts?.name ?? by?.code}</td>
                        <td className="py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${st.className}`}>{st.label}</span>{r.invalid_reason && <span className="ml-1 text-xs text-muted">({r.invalid_reason})</span>}</td>
                      </tr>
                    );
                  })}
                  {(recent ?? []).length === 0 && <tr><td colSpan={4} className="py-4 text-muted">Nenhuma indicação no período.</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>

          {manager && (
            <details className="rounded-xl border border-line bg-surface p-5">
              <summary className="cursor-pointer font-display text-lg font-semibold">Regras do programa</summary>
              <div className="mt-4"><ProgramForm slug={slug} p={program} offerings={offerings ?? []} /></div>
            </details>
          )}
        </>
      )}
    </div>
  );
}

