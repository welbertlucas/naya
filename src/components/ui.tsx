import type { ReactNode } from "react";
import { CHANNEL_COLOR, CHANNEL_LABEL } from "@/lib/channels";

// Componentes do painel, no mesmo visual do Motriz.

export const inputClass = "rounded-lg border border-line bg-ground px-3 py-2 text-sm text-ink";
export const buttonClass = "rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-50";
export const ghostButtonClass = "rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground disabled:opacity-50";

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2 font-display text-2xl font-bold ${light ? "text-white" : ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.svg" alt="" width={30} height={30} className="size-[30px]" />
      <span>naya<span className={light ? "text-[#b9a4ff]" : "text-accent"}>.ia</span></span>
    </span>
  );
}

export function PageHeader({ eyebrow, title, subtitle, actions, children }: { eyebrow?: string; title: string; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        {eyebrow && <p className="font-mono text-xs uppercase tracking-wider text-muted">{eyebrow}</p>}
        <h1 className="font-display text-3xl font-bold">{title}</h1>
        {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
      </div>
      {actions}
      {children}
    </header>
  );
}

export function Card({ title, note, children, className = "", actions }: { title?: string; note?: string; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={`flex flex-col gap-4 rounded-xl border border-line bg-surface p-5 ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          {title && <h2 className="font-display text-lg font-semibold">{title}</h2>}
          {note && <span className="text-xs text-muted">{note}</span>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 text-xs text-muted ${className}`}>
      {label}
      {children}
    </label>
  );
}

export function Delta({ value, invert = false }: { value: number | null; invert?: boolean }) {
  if (value === null) return <span className="text-xs text-muted">sem comparação</span>;
  if (value === 0) return <span className="text-xs text-muted">igual</span>;
  const good = invert ? value < 0 : value > 0;
  return (
    <span className={`rounded-full px-1.5 py-0.5 text-xs font-medium ${good ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad"}`}>
      {value > 0 ? "▲" : "▼"} {Math.abs(Math.round(value * 100))}%
    </span>
  );
}

export function Kpi({ label, value, delta, hint, invert }: { label: string; value: string; delta?: number | null; hint?: string; invert?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-4">
      <span className="text-sm text-muted">{label}</span>
      <span className="font-display text-2xl font-bold">{value}</span>
      <span className="flex flex-wrap items-center gap-2">
        {delta !== undefined && <Delta value={delta} invert={invert} />}
        {hint && <span className="text-xs text-muted">{hint}</span>}
      </span>
    </div>
  );
}

const AVATAR_TONES = ["bg-accent-soft text-accent-ink", "bg-ok-soft text-ok", "bg-warn-soft text-warn", "bg-bad-soft text-bad", "bg-line text-ink"];
// Iniciais num círculo colorido (sem foto): a cor é sempre a mesma para o mesmo nome.
export function Avatar({ name, size = "size-9 text-xs" }: { name: string; size?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
  const hash = [...name].reduce((h, ch) => h + ch.charCodeAt(0), 0);
  return <span className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${size} ${AVATAR_TONES[hash % AVATAR_TONES.length]}`}>{initials}</span>;
}

export function ChannelBadge({ kind, short = false }: { kind: string; short?: boolean }) {
  if (short) return <span className="size-2.5 shrink-0 rounded-full" style={{ background: CHANNEL_COLOR[kind] ?? "#999" }} title={CHANNEL_LABEL[kind] ?? kind} />;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface px-2 py-0.5 text-xs">
      <span className="size-2 rounded-full" style={{ background: CHANNEL_COLOR[kind] ?? "#999" }} aria-hidden />
      {CHANNEL_LABEL[kind] ?? kind}
    </span>
  );
}

const PILL: Record<string, string> = {
  ok: "bg-ok-soft text-ok", bad: "bg-bad-soft text-bad", warn: "bg-warn-soft text-warn", brand: "bg-accent-soft text-accent-ink", muted: "bg-ground text-muted",
};
export function Pill({ tone = "muted", children }: { tone?: keyof typeof PILL; children: ReactNode }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${PILL[tone]}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{children}</p>;
}

// Barras horizontais (valores já calculados pelo banco).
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
          <div className="h-2 rounded-full bg-ground">
            <div className="h-2 rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: r.color ?? "var(--color-accent)" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

// Aviso na tela. Com "message" (vem na URL como ?aviso=...) ou com conteúdo e tom.
export function Notice({ message, tone, children }: { message?: string | string[]; tone?: "brand" | "ok" | "bad" | "warn"; children?: ReactNode }) {
  if (children) return <p role="status" className={`rounded-lg px-4 py-2.5 text-sm ${PILL[tone ?? "brand"]}`}>{children}</p>;
  if (typeof message !== "string") return null;
  return <p role="status" className="rounded-lg border border-line bg-surface px-4 py-2.5 text-sm">{message}</p>;
}

// Tela que o perfil da pessoa não libera.
export function NoAccess({ area }: { area: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-6">
      <h1 className="font-display text-xl font-semibold">{area}</h1>
      <p className="text-sm text-muted">O seu perfil não tem acesso a esta área. Se precisar, peça ao dono do negócio para liberar em Configurações → Usuários e permissões.</p>
    </div>
  );
}
