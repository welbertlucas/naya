// Gráficos do painel, em SVG puro (sem biblioteca). Os números chegam prontos do banco.

export const CHART_COLORS = ["#3b5bdb", "#9db0f2", "#1D7A45", "#D98E1F", "#B42323", "#2f49b8", "#0E7490", "#94A3B8"];

type Slice = { label: string; value: number; color?: string };

// Pizza (rosca): as maiores fatias e o resto em "Outras".
export function PieChart({ items, max = 7, format = (v: number) => String(v), center }: { items: Slice[]; max?: number; format?: (v: number) => string; center?: string }) {
  const sorted = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const slices = sorted.length > max ? [...sorted.slice(0, max), { label: "Outras", value: sorted.slice(max).reduce((s, i) => s + i.value, 0) }] : sorted;
  const total = slices.reduce((s, i) => s + i.value, 0);
  if (!total) return <p className="text-sm text-muted">Sem dados no período.</p>;
  const r = 60, c = 2 * Math.PI * r;
  const lengths = slices.map((sl) => (sl.value / total) * c);
  const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((x, y) => x + y, 0));
  const color = (i: number) => (slices[i] as Slice).color ?? CHART_COLORS[i % CHART_COLORS.length];
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
      <svg viewBox="0 0 160 160" className="size-40 shrink-0" role="img" aria-label="Gráfico de pizza">
        <g transform="rotate(-90 80 80)">
          {slices.map((sl, i) => (
            <circle key={sl.label} cx="80" cy="80" r={r} fill="none" stroke={color(i)} strokeWidth="30" strokeDasharray={`${lengths[i]} ${c - lengths[i]}`} strokeDashoffset={-starts[i]}>
              <title>{`${sl.label}: ${format(sl.value)} (${Math.round((sl.value / total) * 100)}%)`}</title>
            </circle>
          ))}
        </g>
        <text x="80" y="80" className="fill-current text-[12px] font-semibold" textAnchor="middle" dominantBaseline="middle">{center ?? format(total)}</text>
      </svg>
      <ul className="flex w-full min-w-0 flex-col gap-1.5 text-sm">
        {slices.map((sl, i) => (
          <li key={sl.label} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-sm" style={{ background: color(i) }} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{sl.label}</span>
            <span className="text-xs text-muted tabular-nums">{Math.round((sl.value / total) * 100)}%</span>
            <span className="tabular-nums">{format(sl.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Linhas com área, uma série por cor (ex.: leads, agendados e vendas por dia).
export function AreaChart({ labels, series, height = 180, showTotals = true }: { labels: string[]; series: { label: string; values: number[]; color: string }[]; height?: number; showTotals?: boolean }) {
  const n = labels.length;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const W = 600, H = height, pad = 24;
  const x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * (W - 8) + 4);
  const y = (v: number) => H - pad - (v / max) * (H - pad - 8);
  const ticks = n > 1 ? [0, Math.floor((n - 1) / 2), n - 1] : [0];
  return (
    <div className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Gráfico de ${series.map((s) => s.label).join(", ")}`} preserveAspectRatio="none">
        {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1="0" x2={W} y1={y(max * f)} y2={y(max * f)} stroke="currentColor" strokeOpacity="0.08" />)}
        {series.map((s) => {
          const pts = s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
          return (
            <g key={s.label}>
              <polygon points={`${x(0)},${y(0)} ${pts.join(" ")} ${x(n - 1)},${y(0)}`} fill={s.color} fillOpacity="0.12" />
              <polyline points={pts.join(" ")} fill="none" stroke={s.color} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={H - 6} className="fill-current text-[11px] opacity-50" textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>{labels[i]}</text>
        ))}
      </svg>
      <div className="flex flex-wrap gap-4 text-xs text-muted">
        {series.map((s) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span className="size-2 rounded-sm" style={{ background: s.color }} aria-hidden /> {s.label} {showTotals && <b className="font-semibold text-ink">{s.values.reduce((a, b) => a + b, 0)}</b>}
          </span>
        ))}
      </div>
    </div>
  );
}

// Barras horizontais com rótulo e valor.
export function BarList({ items, format = (v: number) => String(v) }: { items: Slice[]; format?: (v: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="text-sm text-muted">Sem dados.</p>;
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {items.map((i, k) => (
        <li key={i.label} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3">
          <span className="truncate">{i.label}</span>
          <span className="h-3 rounded bg-ground"><span className="block h-3 rounded" style={{ width: `${(i.value / max) * 100}%`, background: i.color ?? CHART_COLORS[k % CHART_COLORS.length] }} /></span>
          <span className="text-right tabular-nums">{format(i.value)}</span>
        </li>
      ))}
    </ul>
  );
}

// Barras a partir do zero, para a direita (positivo) ou para a esquerda (negativo). Ex.: saldo de horas.
export function DivergingBars({ items, format }: { items: { label: string; value: number }[]; format: (v: number) => string }) {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.value)));
  if (!items.length) return <p className="text-sm text-muted">Sem dados.</p>;
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {items.map((i) => (
        <li key={i.label} className="grid grid-cols-[minmax(0,9rem)_1fr_4.5rem] items-center gap-3">
          <span className="truncate">{i.label}</span>
          <span className="grid grid-cols-2">
            <span className="flex justify-end border-r border-line">{i.value < 0 && <span className="h-3 rounded-l bg-bad" style={{ width: `${(-i.value / max) * 100}%` }} />}</span>
            <span className="flex">{i.value > 0 && <span className="h-3 rounded-r bg-ok" style={{ width: `${(i.value / max) * 100}%` }} />}</span>
          </span>
          <span className={`text-right tabular-nums ${i.value < 0 ? "text-bad" : i.value > 0 ? "text-ok" : "text-muted"}`}>{format(i.value)}</span>
        </li>
      ))}
    </ul>
  );
}

// Barras empilhadas horizontais (ex.: salário fixo + comissão por pessoa).
export function StackedBars({ items, parts, format }: { items: { label: string; values: number[] }[]; parts: { label: string; color: string }[]; format: (v: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.values.reduce((a, b) => a + b, 0)));
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2 text-sm">
        {items.map((i) => {
          const total = i.values.reduce((a, b) => a + b, 0);
          return (
            <li key={i.label} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3">
              <span className="truncate">{i.label}</span>
              <span className="flex h-3 overflow-hidden rounded bg-ground">
                {i.values.map((v, k) => <span key={k} className="h-3" style={{ width: `${(v / max) * 100}%`, background: parts[k].color }} title={`${parts[k].label}: ${format(v)}`} />)}
              </span>
              <span className="text-right tabular-nums">{format(total)}</span>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-4 text-xs text-muted">
        {parts.map((p) => <span key={p.label} className="flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: p.color }} aria-hidden /> {p.label}</span>)}
      </div>
    </div>
  );
}

// Colunas agrupadas por dia (ex.: leads x conversões), com escala própria para cada série não ficar escondida.
export function ColumnChart({ labels, series, height = 190, format = (v: number) => String(v), unit = "dia" }: { labels: string[]; series: { label: string; values: number[]; color: string; note?: string }[]; height?: number; format?: (v: number) => string; unit?: string }) {
  const n = labels.length;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const ticks = n > 1 ? [0, Math.floor((n - 1) / 2), n - 1] : [0];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-[3px] border-b border-line" style={{ height }} role="img" aria-label={`Gráfico de ${series.map((s) => s.label).join(" e ")} por ${unit}`}>
        {labels.map((l, i) => (
          <div key={l} className="flex h-full flex-1 items-end justify-center gap-[1px]" title={`${l}: ${series.map((s) => `${s.label} ${format(s.values[i])}`).join(", ")}`}>
            {series.map((s) => (
              <span key={s.label} className="w-1/2 max-w-3 rounded-t-sm" style={{ height: `${(s.values[i] / max) * 100}%`, minHeight: s.values[i] ? 3 : 0, background: s.color }} />
            ))}
          </div>
        ))}
      </div>
      <div className="flex justify-between font-mono text-[11px] text-muted">
        {ticks.map((i) => <span key={i}>{labels[i]}</span>)}
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-muted">
        {series.map((s) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden /> {s.label} <b className="font-semibold text-ink">{format(s.values.reduce((a, b) => a + b, 0))}</b>{s.note && <span>{s.note}</span>}
          </span>
        ))}
      </div>
    </div>
  );
}

// Meta do mês: pizza do quanto já foi atingido e barra com a marca do ritmo esperado para hoje.
export function GoalChart({ done, goal, pace, format }: { done: number; goal: number; pace: number; format: (v: number) => string }) {
  const pct = goal > 0 ? done / goal : 0;
  const shown = Math.min(pct, 1);
  const r = 60, c = 2 * Math.PI * r;
  const ahead = pct >= pace;
  const color = pct >= 1 ? "#1D7A45" : ahead ? "#3b5bdb" : "#D98E1F";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-4 sm:flex-row">
        <svg viewBox="0 0 160 160" className="size-40 shrink-0" role="img" aria-label={`Meta atingida: ${Math.round(pct * 100)}%`}>
          <circle cx="80" cy="80" r={r} fill="none" stroke="currentColor" strokeOpacity="0.08" strokeWidth="26" />
          <circle cx="80" cy="80" r={r} fill="none" stroke={color} strokeWidth="26" strokeDasharray={`${shown * c} ${c}`} strokeLinecap="round" transform="rotate(-90 80 80)" />
          <text x="80" y="74" className="fill-current text-[26px] font-bold" textAnchor="middle" dominantBaseline="middle">{Math.round(pct * 100)}%</text>
          <text x="80" y="100" className="fill-current text-[10px] opacity-60" textAnchor="middle">da meta</text>
        </svg>
        <dl className="flex w-full flex-col gap-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-muted">Faturado até agora</dt><dd className="font-semibold tabular-nums">{format(done)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted">Meta do mês</dt><dd className="tabular-nums">{format(goal)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted">{done >= goal ? "Acima da meta" : "Falta"}</dt><dd className={`tabular-nums ${done >= goal ? "text-ok" : ""}`}>{format(Math.abs(goal - done))}</dd></div>
          <p className={`mt-1 rounded-lg px-3 py-2 text-xs ${pct >= 1 ? "bg-ok-soft text-ok" : ahead ? "bg-accent-soft text-accent-ink" : "bg-warn-soft text-warn"}`}>
            {pct >= 1 ? "Meta batida! 🎉" : ahead ? `Acima do ritmo: o esperado para hoje era ${Math.round(pace * 100)}% da meta.` : `Abaixo do ritmo: o esperado para hoje era ${Math.round(pace * 100)}% da meta (${format(goal * pace)}).`}
          </p>
        </dl>
      </div>
      <div className="flex flex-col gap-1">
        <div className="relative h-4 rounded-full bg-ground">
          <div className="h-4 rounded-full" style={{ width: `${shown * 100}%`, background: color }} />
          <div className="absolute -top-1 h-6 w-0.5 bg-ink" style={{ left: `${Math.min(pace, 1) * 100}%` }} title={`Ritmo esperado hoje: ${Math.round(pace * 100)}%`} />
        </div>
        <div className="flex justify-between font-mono text-[11px] text-muted"><span>0</span><span className="flex items-center gap-1"><span className="inline-block h-3 w-0.5 bg-ink" aria-hidden /> ritmo esperado para hoje</span><span>{format(goal)}</span></div>
      </div>
    </div>
  );
}

// Funil: cada etapa como uma barra centralizada, com quantos seguiram da etapa anterior.
export function FunnelChart({ items }: { items: { label: string; value: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.some((i) => i.value)) return <p className="text-sm text-muted">Sem dados no período.</p>;
  return (
    <ol className="flex flex-col gap-1.5 text-sm">
      {items.map((i, k) => (
        <li key={i.label} className="grid grid-cols-[minmax(0,8rem)_1fr_4.5rem] items-center gap-3">
          <span className="truncate">{i.label}</span>
          <span className="flex justify-center">
            <span className="grid h-8 place-items-center rounded-md text-xs font-semibold text-white tabular-nums"
              style={{ width: `${Math.max(8, (i.value / max) * 100)}%`, background: CHART_COLORS[k % CHART_COLORS.length] }}>
              {i.value.toLocaleString("pt-BR")}
            </span>
          </span>
          <span className="text-right text-xs text-muted tabular-nums">{k === 0 ? "" : items[k - 1].value ? `${Math.round((i.value / items[k - 1].value) * 100)}% seguem` : "—"}</span>
        </li>
      ))}
    </ol>
  );
}
