// Gráficos do painel, em SVG puro (sem biblioteca). Os números chegam prontos do banco.

// Paleta dos gráficos: só cores que já existem nos tokens do sistema (azul dos ícones, verde, âmbar, vermelho e cinza do
// destaque) e versões mais claras delas para passar de 5 categorias. Nada de cor nova.
export const CHART_PRIMARY = "var(--color-icon)";
export const CHART_COLORS = [
  "var(--color-icon)", "var(--color-ok)", "var(--color-warn)", "var(--color-bad)", "var(--color-accent)",
  "color-mix(in srgb, var(--color-icon) 50%, white)", "color-mix(in srgb, var(--color-ok) 50%, white)", "color-mix(in srgb, var(--color-warn) 50%, white)",
];

type Slice = { label: string; value: number; color?: string };

// Pizza (rosca): as maiores fatias e o resto em "Outras". Cada fatia é um arco desenhado direto (nada de tracejado),
// então as bordas ficam retas e certinhas em qualquer proporção: 1 categoria, 2, muitas ou fatias minúsculas.
const PIE_R = 60, PIE_W = 30, PIE_C = 80;
export function pieArcs(values: number[]): { path: string | null; full: boolean; fraction: number }[] {
  const total = values.reduce((s, v) => s + v, 0);
  let acc = 0;
  return values.map((v) => {
    const f = total ? v / total : 0;
    const start = acc;
    acc += f;
    if (f >= 0.9999) return { path: null, full: true, fraction: f };
    const a0 = 2 * Math.PI * start - Math.PI / 2, a1 = 2 * Math.PI * (start + f) - Math.PI / 2;
    const p = (a: number) => `${(PIE_C + PIE_R * Math.cos(a)).toFixed(3)} ${(PIE_C + PIE_R * Math.sin(a)).toFixed(3)}`;
    return { path: `M ${p(a0)} A ${PIE_R} ${PIE_R} 0 ${f > 0.5 ? 1 : 0} 1 ${p(a1)}`, full: false, fraction: f };
  });
}

export function PieChart({ items, max = 7, format = (v: number) => String(v), center }: { items: Slice[]; max?: number; format?: (v: number) => string; center?: string }) {
  const sorted = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const slices = sorted.length > max ? [...sorted.slice(0, max), { label: "Outras", value: sorted.slice(max).reduce((s, i) => s + i.value, 0) }] : sorted;
  const total = slices.reduce((s, i) => s + i.value, 0);
  if (!total) return <p className="text-sm text-muted">Sem dados no período.</p>;
  const arcs = pieArcs(slices.map((sl) => sl.value));
  const color = (i: number) => (slices[i] as Slice).color ?? CHART_COLORS[i % CHART_COLORS.length];
  const pct = (v: number) => (v / total >= 0.995 ? 100 : Math.max(v > 0 && v / total < 0.01 ? 1 : 0, Math.round((v / total) * 100)));
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <svg viewBox="0 0 160 160" className="size-36 shrink-0 sm:size-40" role="img" aria-label="Gráfico de pizza">
        {slices.map((sl, i) => {
          const title = <title>{`${sl.label}: ${format(sl.value)} (${pct(sl.value)}%)`}</title>;
          return arcs[i].full
            ? <circle key={sl.label} cx={PIE_C} cy={PIE_C} r={PIE_R} fill="none" strokeWidth={PIE_W} style={{ stroke: color(i) }}>{title}</circle>
            : <path key={sl.label} d={arcs[i].path!} fill="none" strokeWidth={PIE_W} style={{ stroke: color(i) }}>{title}</path>;
        })}
        <text x={PIE_C} y={PIE_C} className="fill-current text-[16px] font-semibold" textAnchor="middle" dominantBaseline="central">{center ?? format(total)}</text>
      </svg>
      <ul className="flex w-full min-w-0 flex-col gap-1.5 text-sm">
        {slices.map((sl, i) => (
          <li key={sl.label} className="flex items-start gap-2">
            <span className="mt-1.5 size-2.5 shrink-0 rounded-sm" style={{ background: color(i) }} aria-hidden />
            <span className="min-w-0 flex-1 break-words leading-snug" title={sl.label}>{sl.label}</span>
            <span className="shrink-0 text-xs leading-snug text-muted tabular-nums">{pct(sl.value)}%</span>
            <span className="w-10 shrink-0 text-right leading-snug tabular-nums">{format(sl.value)}</span>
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
  const ticks = [...new Set(n > 1 ? [0, Math.floor((n - 1) / 2), n - 1] : [0])]; // com 2 dias, o do meio é o primeiro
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
// `max`: fundo de escala fixo (ex.: 100 para o NPS); sem ele, a maior barra preenche o lado.
export function DivergingBars({ items, format, max: fixedMax }: { items: { label: string; value: number }[]; format: (v: number) => string; max?: number }) {
  const max = fixedMax ?? Math.max(1, ...items.map((i) => Math.abs(i.value)));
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
  const ticks = [...new Set(n > 1 ? [0, Math.floor((n - 1) / 2), n - 1] : [0])]; // com 2 dias, o do meio é o primeiro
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
  const color = pct >= 1 ? "var(--color-ok)" : ahead ? CHART_PRIMARY : "var(--color-warn)";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-4 sm:flex-row">
        <svg viewBox="0 0 160 160" className="size-40 shrink-0" role="img" aria-label={`Meta atingida: ${Math.round(pct * 100)}%`}>
          <circle cx="80" cy="80" r={r} fill="none" stroke="currentColor" strokeOpacity="0.08" strokeWidth="26" />
          <circle cx="80" cy="80" r={r} fill="none" style={{ stroke: color }} strokeWidth="26" strokeDasharray={`${shown * c} ${c}`} strokeLinecap="round" transform="rotate(-90 80 80)" />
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

// Medidor em arco (meia-lua): valor de `min` a `max`, com o número no centro. A cor segue a faixa (`tone`).
export function Gauge({ value, min = 0, max = 100, display, caption, tone = "var(--color-icon)" }: { value: number | null; min?: number; max?: number; display?: string; caption?: string; tone?: string }) {
  const R = 78, W = 16, CX = 100, CY = 96;
  const f = value === null ? 0 : Math.min(1, Math.max(0, (value - min) / (max - min || 1)));
  const pt = (frac: number) => `${(CX + R * Math.cos(Math.PI + frac * Math.PI)).toFixed(2)} ${(CY + R * Math.sin(Math.PI + frac * Math.PI)).toFixed(2)}`;
  const arc = (frac: number) => `M ${pt(0)} A ${R} ${R} 0 0 1 ${pt(frac)}`;
  return (
    <svg viewBox="0 0 200 118" className="w-full max-w-[260px]" role="img" aria-label={caption ? `${caption}: ${display ?? value ?? "sem dados"}` : undefined}>
      <path d={arc(0.9999)} fill="none" stroke="currentColor" strokeOpacity="0.08" strokeWidth={W} strokeLinecap="round" />
      {f > 0.001 && <path d={arc(f)} fill="none" style={{ stroke: tone }} strokeWidth={W} strokeLinecap="round" />}
      <text x={CX} y={CY - 14} className="fill-current font-display text-[32px] font-bold" textAnchor="middle">{display ?? (value === null ? "—" : String(value))}</text>
      {caption && <text x={CX} y={CY + 6} className="fill-current text-[11px] opacity-60" textAnchor="middle">{caption}</text>}
      <text x={CX - R} y={CY + 18} className="fill-current text-[9px] opacity-40" textAnchor="middle">{min}</text>
      <text x={CX + R} y={CY + 18} className="fill-current text-[9px] opacity-40" textAnchor="middle">{max}</text>
    </svg>
  );
}

// Barra única dividida em partes (ex.: promotores / neutros / detratores), com legenda embaixo.
export function SplitBar({ parts, format = (v: number) => String(v) }: { parts: { label: string; value: number; color: string }[]; format?: (v: number) => string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <p className="text-sm text-muted">Sem dados no período.</p>;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-3 overflow-hidden rounded-full bg-ground" role="img" aria-label={parts.map((p) => `${p.label}: ${format(p.value)}`).join(", ")}>
        {parts.map((p) => p.value > 0 && <span key={p.label} title={`${p.label}: ${format(p.value)}`} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)}
      </div>
      <ul className="grid grid-cols-3 gap-2 text-xs">
        {parts.map((p) => (
          <li key={p.label} className="flex flex-col">
            <span className="flex items-center gap-1.5 text-muted"><span className="size-2 rounded-sm" style={{ background: p.color }} aria-hidden />{p.label}</span>
            <span className="text-sm font-semibold tabular-nums">{Math.round((p.value / total) * 100)}% <span className="text-xs font-normal text-muted">({format(p.value)})</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Mini-linha de evolução (aceita valores negativos). Sem eixos: serve para ver a tendência de relance.
export function Sparkline({ points, label }: { points: { label: string; value: number }[]; label: string }) {
  if (points.length < 2) return null;
  const W = 240, H = 44, pad = 4;
  const vs = points.map((p) => p.value);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const x = (i: number) => (i / (points.length - 1)) * (W - pad * 2) + pad;
  const y = (v: number) => H - pad - ((v - lo) / (hi - lo || 1)) * (H - pad * 2);
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-11 w-full text-accent" preserveAspectRatio="none" role="img" aria-label={label}>
      <polygon points={`${x(0)},${H - pad} ${line} ${x(points.length - 1)},${H - pad}`} fill="currentColor" fillOpacity="0.1" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <circle cx={x(points.length - 1)} cy={y(vs[vs.length - 1])} r="3" fill="currentColor"><title>{`${points[points.length - 1].label}: ${vs[vs.length - 1]}`}</title></circle>
    </svg>
  );
}
