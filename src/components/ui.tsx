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

// Ícone de cada canal (em vez de só uma bolinha colorida). Traço simples, no mesmo estilo dos outros ícones do painel.
function ChannelIcon({ kind, className }: { kind: string; className: string }) {
  const stroke = { fill: "none" as const, stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (kind === "whatsapp") {
    return <svg viewBox="0 0 24 24" className={className} {...stroke} aria-hidden><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z" /></svg>;
  }
  if (kind === "instagram") {
    return (
      <svg viewBox="0 0 24 24" className={className} {...stroke} aria-hidden>
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.3" cy="6.7" r=".6" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (kind === "telegram") {
    return <svg viewBox="0 0 24 24" className={className} {...stroke} aria-hidden><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>;
  }
  // Chat do site, Messenger e outros: balão de conversa genérico.
  return <svg viewBox="0 0 24 24" className={className} {...stroke} aria-hidden><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" /></svg>;
}

export function ChannelBadge({ kind, short = false }: { kind: string; short?: boolean }) {
  const color = CHANNEL_COLOR[kind] ?? "#999";
  if (short) {
    return (
      <span className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-full text-white" style={{ background: color }} title={CHANNEL_LABEL[kind] ?? kind}>
        <ChannelIcon kind={kind} className="size-[11px]" />
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface px-2 py-0.5 text-xs">
      <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-white" style={{ background: color }}>
        <ChannelIcon kind={kind} className="size-2.5" />
      </span>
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
