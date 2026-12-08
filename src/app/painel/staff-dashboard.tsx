import Link from "next/link";
import { MICROS_PER_CENT } from "@/lib/ai-budget";
import { createCompany } from "./actions";
import { ColumnChart } from "@/components/charts";
import { Card, Field, Kpi, Notice, Pill, buttonClass, inputClass } from "@/components/ui";
import { formatDay, formatInt, formatPct, plural } from "@/lib/format";
import type { StaffClientRow, StaffOverview } from "@/lib/metrics";

const PLAN: Record<string, { label: string; tone: "muted" | "brand" | "ok" }> = { teste: { label: "Teste", tone: "muted" }, essencial: { label: "Essencial", tone: "brand" }, completo: { label: "Completo", tone: "ok" } };
const usd = (micros: number) => `US$ ${(micros / 1e6).toFixed(2).replace(".", ",")}`; // custo de IA em dólar, como em Configurações → IA
const daysAgo = (iso: string | null, nowMs: number) => (iso ? Math.floor((nowMs - Date.parse(iso)) / 86400000) : null);

// O que precisa de atenção em cada empresa (sem contar as de exemplo).
function attention(c: StaffClientRow, nowMs: number) {
  const out: { text: string; tone: "bad" | "warn" }[] = [];
  if (c.channels_error) out.push({ text: `${c.channels_error} ${plural(c.channels_error, "canal", "canais")} com erro`, tone: "bad" });
  if (c.waiting) out.push({ text: `${c.waiting} esperando resposta da equipe`, tone: "warn" });
  const budget = c.daily_ai_budget_cents * MICROS_PER_CENT; // centavos de dólar → milionésimos de dólar
  if (budget === 0) out.push({ text: "IA desligada (teto de gasto em zero)", tone: "warn" });
  else if (c.ai_today_micros >= budget * 0.8) out.push({ text: "IA perto do teto de gasto do dia", tone: "warn" });
  if (c.brain_score < 50) out.push({ text: `Cérebro em ${c.brain_score}%`, tone: "warn" });
  if (c.brain_pending) out.push({ text: `${c.brain_pending} ${plural(c.brain_pending, "pergunta", "perguntas")} sem resposta no Cérebro`, tone: "warn" });
  if (!c.channels_on) out.push({ text: "Nenhum canal conectado", tone: "warn" });
  const idle = daysAgo(c.last_message_at, nowMs);
  if (c.channels_on && (idle === null || idle >= 7)) out.push({ text: idle === null ? "Nunca recebeu mensagem" : `Sem mensagens há ${idle} dias`, tone: "bad" });
  return out;
}

export function StaffDashboard({ data, period, nowMs, aviso }: { data: StaffOverview; period: { key: string; label: string }; nowMs: number; aviso?: string }) {
  const t = data.totals;
  const real = data.clients.filter((c) => !c.demo);
  const alerts = real.map((c) => ({ c, items: attention(c, nowMs) })).filter((x) => x.items.length);
  return (
    <div className="flex flex-col gap-6">
      <Notice message={aviso} />
      <nav aria-label="Período" className="flex w-fit gap-1 rounded-xl border border-line bg-surface p-1 text-sm">
        {[["7d", "7 dias"], ["30d", "30 dias"], ["90d", "90 dias"]].map(([k, l]) => (
          <Link key={k} href={`/painel?periodo=${k}`} aria-current={period.key === k ? "page" : undefined}
            className={`rounded-lg px-3 py-1.5 ${period.key === k ? "bg-accent text-white" : "text-muted hover:text-ink"}`}>{l}</Link>
        ))}
      </nav>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Empresas" value={formatInt(t.clients ?? 0)} hint={`${t.paying ?? 0} pagantes · ${t.trial ?? 0} em teste · ${t.demo ?? 0} exemplo`} />
        <Kpi label="Conversas" value={formatInt(t.conversations ?? 0)} hint={`${formatPct(t.ai_only ?? 0, t.conversations ?? 0)} resolvidas só pela IA`} />
        <Kpi label="Agendamentos feitos" value={formatInt(t.booked ?? 0)} hint={`${formatInt(t.new_contacts ?? 0)} contatos novos`} />
        <Kpi label="Custo de IA das empresas" value={usd(t.ai_cost_micros ?? 0)} hint={`estimativa; ${formatInt(t.messages ?? 0)} mensagens no período`} />
        <Kpi label="Custo da Naya (vetores, voz e tradução)" value={usd(t.platform_cost_micros ?? 0)} hint="estimativa pelo preço de tabela, antes da cota grátis" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card title="Mensagens por dia (todas as empresas)" note={period.label}>
          {data.daily.length ? (
            <ColumnChart labels={data.daily.map((d) => d.day.split("-").reverse().slice(0, 2).join("/"))} series={[{ label: "Mensagens", values: data.daily.map((d) => d.messages), color: "#6B46E5" }]} />
          ) : <p className="text-sm text-muted">Sem mensagens no período.</p>}
        </Card>
        <Card title="Precisa de atenção" note={`${alerts.length} ${plural(alerts.length, "empresa", "empresas")}`}>
          {alerts.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {alerts.map(({ c, items }) => (
                <li key={c.id} className="flex flex-col gap-1.5 py-2.5">
                  <Link href={`/c/${c.slug}`} className="font-medium hover:text-accent">{c.name}</Link>
                  <div className="flex flex-wrap gap-1">{items.map((i) => <Pill key={i.text} tone={i.tone}>{i.text}</Pill>)}</div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">{real.length ? "Tudo em ordem nas empresas. 🎉" : "Nenhuma empresa real ainda (só as de exemplo)."}</p>}
        </Card>
      </div>

      <Card title="Empresas" note={`${data.clients.length} no total`}>
        <div className="-mx-2 overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>{["Empresa", "Plano", "Canais", "Conversas", "Só IA", "Agend.", "Esperando", "Cérebro", "IA hoje", "Última mensagem", ""].map((h) => <th key={h} className="px-2 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.clients.map((c) => (
                <tr key={c.id} className="hover:bg-ground">
                  <td className="px-2 py-2.5">
                    <span className="block font-medium">{c.name}</span>
                    <span className="text-xs text-muted">Desde {formatDay(c.created_at)} · {c.members} {plural(c.members, "usuário", "usuários")}</span>
                  </td>
                  <td className="px-2">{c.demo ? <Pill>Exemplo</Pill> : <Pill tone={PLAN[c.plan]?.tone ?? "muted"}>{PLAN[c.plan]?.label ?? c.plan}</Pill>}</td>
                  <td className="px-2">{c.channels_on}{c.channels_error ? <span className="ml-1 text-bad">· {c.channels_error} erro</span> : null}</td>
                  <td className="px-2">{formatInt(c.conversations)}</td>
                  <td className="px-2">{formatPct(c.ai_only, c.conversations)}</td>
                  <td className="px-2">{formatInt(c.booked)}</td>
                  <td className={`px-2 ${c.waiting ? "font-semibold text-warn" : ""}`}>{c.waiting}</td>
                  <td className="px-2">
                    <span className="flex items-center gap-2"><span className="h-1.5 w-12 rounded-full bg-ground"><span className="block h-1.5 rounded-full bg-accent" style={{ width: `${c.brain_score}%` }} /></span>{c.brain_score}%</span>
                  </td>
                  <td className="px-2">{usd(c.ai_today_micros)}</td>
                  <td className="px-2 text-muted">{c.last_message_at ? formatDay(c.last_message_at) : "—"}</td>
                  <td className="px-2 text-right">
                    <span className="flex items-center justify-end gap-2">
                      <Link href={`/painel/empresa/${c.slug}/modulos`} className="whitespace-nowrap rounded-lg border border-line px-3 py-1 text-xs hover:border-accent hover:text-accent">Módulos</Link>
                      <Link href={`/painel/empresa/${c.slug}/whatsapp-qr`} className="whitespace-nowrap rounded-lg border border-line px-3 py-1 text-xs hover:border-accent hover:text-accent">WhatsApp por QR</Link>
                      <Link href={`/c/${c.slug}`} className="whitespace-nowrap rounded-lg border border-line px-3 py-1 text-xs hover:border-accent hover:text-accent">Entrar</Link>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Nova empresa">
        <form action={createCompany} className="grid gap-3 sm:grid-cols-[1fr_160px_auto] sm:items-end">
          <Field label="Nome da academia"><input name="name" required maxLength={120} placeholder="Ex.: Academia Movimento" className={inputClass} /></Field>
          <Field label="Plano"><select name="plan" className={inputClass}>{Object.entries(PLAN).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
          <button className={buttonClass}>Criar e configurar</button>
        </form>
        <p className="mt-2 text-xs text-muted">A empresa nasce com os perfis de acesso e a IA no modo sem custo. Depois, em Configurações › Usuários, convide o dono.</p>
      </Card>
    </div>
  );
}
