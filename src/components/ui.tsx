import type { ReactNode } from "react";
import { CHANNEL_COLOR, CHANNEL_LABEL } from "@/lib/channels";

export const buttonClass = "inline-flex items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50";
export const ghostButtonClass = "inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-card px-3 py-2 text-sm font-medium hover:bg-brand-soft disabled:opacity-50";
export const inputClass = "w-full rounded-lg border border-line bg-card px-3 py-2 text-base text-foreground placeholder:text-muted focus:border-brand focus:outline-none";

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className={`font-display text-xl font-bold ${light ? "text-white" : ""}`}>
      Naya<span className={light ? "text-[#c9a3f0]" : "text-brand"}>.ia</span>
    </span>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-2xl font-bold">{title}</h1>
        {subtitle && <p className="mt-1 text-muted">{subtitle}</p>}
      </div>
      {actions}
    </header>
  );
}

export function Card({ title, children, className = "", actions }: { title?: string; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={`rounded-2xl border border-line bg-card p-5 ${className}`}>
      {(title || actions) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="font-display font-semibold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Delta({ value, invert = false }: { value: number | null; invert?: boolean }) {
  if (value === null) return <span className="text-xs text-muted">sem comparação</span>;
  if (value === 0) return <span className="text-xs text-muted">igual</span>;
  const good = invert ? value < 0 : value > 0;
  return (
    <span className={`text-xs font-medium ${good ? "text-ok" : "text-bad"}`}>
      {value > 0 ? "▲" : "▼"} {Math.abs(Math.round(value * 100))}%
    </span>
  );
}

export function Kpi({ label, value, delta, hint, invert }: { label: string; value: string; delta?: number | null; hint?: string; invert?: boolean }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-line bg-card p-4">
      <span className="text-sm text-muted">{label}</span>
      <span className="font-display text-2xl font-bold">{value}</span>
      <span className="flex flex-wrap items-center gap-2">
        {delta !== undefined && <Delta value={delta} invert={invert} />}
        {hint && <span className="text-xs text-muted">{hint}</span>}
      </span>
    </div>
  );
}

export function ChannelBadge({ kind, short = false }: { kind: string; short?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted" title={CHANNEL_LABEL[kind] ?? kind}>
      <span className="size-2.5 rounded-full" style={{ background: CHANNEL_COLOR[kind] ?? "#999" }} aria-hidden />
      {!short && (CHANNEL_LABEL[kind] ?? kind)}
    </span>
  );
}

const PILL: Record<string, string> = {
  ok: "bg-ok-soft text-ok", bad: "bg-bad-soft text-bad", warn: "bg-warn-soft text-warn", brand: "bg-brand-soft text-brand", muted: "bg-line text-muted",
};
export function Pill({ tone = "muted", children }: { tone?: keyof typeof PILL; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${PILL[tone]}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{children}</p>;
}

// Barras horizontais simples (valores já calculados pelo banco).
export function Bars({ rows, format = (n: number) => String(n) }: { rows: { label: ReactNode; value: number; color?: string }[]; format?: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((r, i) => (
        <li key={i} className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-sm">
            <span>{r.label}</span>
            <span className="font-medium">{format(r.value)}</span>
          </div>
          <div className="h-2 rounded-full bg-brand-soft">
            <div className="h-2 rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: r.color ?? "var(--brand)" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Notice({ tone = "brand", children }: { tone?: "brand" | "ok" | "bad" | "warn"; children: ReactNode }) {
  return <p className={`rounded-xl px-4 py-3 text-sm ${PILL[tone]}`}>{children}</p>;
}
