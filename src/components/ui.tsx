import type { ReactNode } from "react";
import Link from "next/link";
import { CHANNEL_COLOR, channelName } from "@/lib/channels";

// Componentes do painel, no mesmo visual do Motriz.

export const inputClass = "rounded-lg border border-line bg-ground px-3 py-2 text-sm text-ink";
export const buttonClass = "rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-50";
export const ghostButtonClass = "rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground disabled:opacity-50";

// Ícones pequenos reaproveitados em mais de um lugar (traço simples, nada de emoji).
export function LockIcon({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="4.5" y="9" width="11" height="8" rx="1.8" /><path d="M6.8 9V6.3a3.2 3.2 0 0 1 6.4 0V9" /></svg>;
}
export function GlobeIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><circle cx="10" cy="10" r="7.5" /><path d="M2.5 10h15M10 2.5c2.2 2 3.3 4.8 3.3 7.5s-1.1 5.5-3.3 7.5c-2.2-2-3.3-4.8-3.3-7.5S7.8 4.5 10 2.5Z" /></svg>;
}
export function CheckIcon({ size = 13 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 10.5 8 14.5 16 5.5" /></svg>;
}
export function BellIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden><path d="M5 8a5 5 0 0 1 10 0c0 5 2 6 2 6H3s2-1 2-6M8.5 17a1.7 1.7 0 0 0 3 0" /></svg>;
}
export function ChatIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M17.5 10a7.5 7.5 0 0 1-11.15 6.54L3 17.5l1.1-3.3A7.5 7.5 0 1 1 17.5 10Z" /></svg>;
}
export function MailIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="2.5" y="4.5" width="15" height="11" rx="1.8" /><path d="M3 5.5l7 5.5 7-5.5" /></svg>;
}
export function EyeIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M1.5 10S4.5 4 10 4s8.5 6 8.5 6-3 6-8.5 6-8.5-6-8.5-6Z" /><circle cx="10" cy="10" r="2.3" /></svg>;
}
export function DownloadIcon({ size = 13 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M10 3v10m0 0-3.5-3.5M10 13l3.5-3.5M3.5 15.5V17h13v-1.5" /></svg>;
}
export function StarIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden><path d="M10 2.5l2.35 4.76 5.25.76-3.8 3.7.9 5.23L10 14.5l-4.7 2.45.9-5.23-3.8-3.7 5.25-.76L10 2.5Z" /></svg>;
}
export function RefreshIcon({ size = 14, spinning = false }: { size?: number; spinning?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={spinning ? "animate-spin" : ""}>
      <path d="M16.5 10a6.5 6.5 0 1 1-2-4.7" /><path d="M16.5 3v4h-4" />
    </svg>
  );
}
export function PersonIcon({ size = 15 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="10" cy="6.5" r="3.5" /><path d="M3 17c0-3.5 3-6 7-6s7 2.5 7 6" /></svg>;
}
export function KeyIcon({ size = 15 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="7" cy="13" r="3.2" /><path d="M9.3 10.7 16 4M13.5 7.5l2 2M16 4l2 2" /></svg>;
}
export function GearIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}
export function ReceiptIcon({ size = 15 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 2.5h10v15l-2-1.3-1.5 1.3-1.5-1.3-1.5 1.3L7 16.2l-2 1.3v-15Z" /><path d="M7.3 6.5h5.4M7.3 9.5h5.4" /></svg>;
}
export function ChecklistIcon({ size = 15 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 5.5 4.3 6.8 6.5 4.5M3 11.5l1.3 1.3 2.2-2.3M3 17.5l1.3 1.3 2.2-2.3" /><path d="M9.5 5.5h7.5M9.5 11.5h7.5M9.5 17.5h7.5" /></svg>;
}
export function SwitchIcon({ size = 15 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 6h11l-2.5-2.5M17 14H6l2.5 2.5" /></svg>;
}
export function LogoutIcon({ size = 15 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M8 17H4.5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1H8M13.5 14l3.5-4-3.5-4M17 10H7.5" /></svg>;
}
export function AttachIcon({ size = 15 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M13.5 6.5 8 12a2 2 0 0 0 2.8 2.8L16.5 9a4 4 0 1 0-5.6-5.6L5 9.3a5.8 5.8 0 0 0 8.2 8.2" /></svg>;
}
export function PaletteIcon({ size = 15 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M10 17.5A7.5 7.5 0 1 1 17.5 10c0 1.4-.9 2.2-2.2 2.2h-1.6c-.9 0-1.4 1-.8 1.7l.2.2c.6.7.1 1.9-.8 1.9A7.5 7.5 0 0 1 10 17.5Z" /><circle cx="7" cy="8.3" r=".9" fill="currentColor" stroke="none" /><circle cx="10.5" cy="6.3" r=".9" fill="currentColor" stroke="none" /><circle cx="13.5" cy="8.5" r=".9" fill="currentColor" stroke="none" /></svg>;
}
export function ImageIcon({ size = 13 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="2.5" y="3.5" width="15" height="13" rx="1.8" /><circle cx="7" cy="8" r="1.4" /><path d="m4 15 4.2-4.2a1.5 1.5 0 0 1 2.1 0L14 14.5M12.5 12l1-1a1.5 1.5 0 0 1 2.1 0l1.9 1.9" /></svg>;
}
export function MicIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden><rect x="7" y="2.5" width="6" height="10" rx="3" /><path d="M4 9.5a6 6 0 0 0 12 0M10 15.5V18" /></svg>;
}
export function ExternalLinkIcon({ size = 13 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M8.5 4.5h-4a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-4M11.5 3.5H16v4.5M15.5 4.5l-6.7 6.7" /></svg>;
}
export function PencilIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M13.3 3.5a1.8 1.8 0 0 1 2.6 2.6L6.3 15.7l-3.4.8.8-3.4 9.6-9.6Z" /></svg>;
}
export function DuplicateIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="7" y="7" width="9.5" height="9.5" rx="1.6" /><path d="M13 7V4.8A1.8 1.8 0 0 0 11.2 3H4.8A1.8 1.8 0 0 0 3 4.8v6.4A1.8 1.8 0 0 0 4.8 13H7" /></svg>;
}
export function TrashIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M15 5.5l-.6 9.8a1.8 1.8 0 0 1-1.8 1.7H7.4a1.8 1.8 0 0 1-1.8-1.7L5 5.5" /></svg>;
}
export function CalendarIcon({ size = 15 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="4.5" width="14" height="12.5" rx="2" /><path d="M3 8.5h14M7 2.8v3.4M13 2.8v3.4" /></svg>;
}
export function ChevronDownIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5.5 8 4.5 4.5L14.5 8" /></svg>;
}
export function PlusIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M10 3.5v13M3.5 10h13" /></svg>;
}
export function RocketIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9.5 12.5 7 14l.5-3M11.3 14.2 13 10l-3 1.3M7.3 11 9 4.8C10.3 2.5 13.2 2 15.5 2c.3 2.3-.2 5.2-2.5 6.5L7 10" /><circle cx="11.7" cy="8.3" r="1.1" /></svg>;
}
export function SearchIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><circle cx="9" cy="9" r="5.5" /><path d="m13.2 13.2 3.8 3.8" /></svg>;
}
// Estrelinha (mesmo espírito do "✦"/"✨" que a IA usava, agora em traço): botões que criam algo automaticamente.
export function SparkleIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden><path d="M9 2.5c.3 2.9 1 4.5 2 5.5s2.6 1.7 5.5 2c-2.9.3-4.5 1-5.5 2s-1.7 2.6-2 5.5c-.3-2.9-1-4.5-2-5.5S4.4 10.3 1.5 10c2.9-.3 4.5-1 5.5-2s1.7-2.6 2-5.5Z" /></svg>;
}
export function BrainIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 3.5a2.5 2.5 0 0 0-2.5 2.5v.2A2.5 2.5 0 0 0 4 8.5v1a2.5 2.5 0 0 0 1 2 2.5 2.5 0 0 0 2.2 3.9H8V3.5Z" />
      <path d="M12 3.5a2.5 2.5 0 0 1 2.5 2.5v.2A2.5 2.5 0 0 1 16 8.5v1a2.5 2.5 0 0 1-1 2 2.5 2.5 0 0 1-2.2 3.9H12V3.5Z" />
    </svg>
  );
}
export function DragHandleIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <circle cx="7" cy="5" r="1.3" /><circle cx="13" cy="5" r="1.3" />
      <circle cx="7" cy="10" r="1.3" /><circle cx="13" cy="10" r="1.3" />
      <circle cx="7" cy="15" r="1.3" /><circle cx="13" cy="15" r="1.3" />
    </svg>
  );
}

// Logo para o menu lateral escuro: a versão oficial da Naya com o texto claro (fundo transparente, sem caixa branca ao redor).
export function LogoDark() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/naya-logo-dark.png" alt="Naya.ia" width={720} height={190} className="h-8 w-auto" />
  );
}

export function Logo() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/naya-logo.png" alt="Naya.ia" width={720} height={185} className="h-8 w-auto" />
  );
}

// Trilha "Pesquisas / Resultados" acima do título — substitui a navegação em abas nas telas internas do
// NPS/Pesquisas, já que a navegação entre Visão geral/Pesquisas/Respostas agora mora no submenu da sidebar.
export function Breadcrumb({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav className="flex flex-wrap items-center gap-1.5 text-xs text-muted" aria-label="Caminho">
      {items.map((it, i) => (
        <span key={i} className="flex items-center gap-1.5">
          {i > 0 && <span aria-hidden>/</span>}
          {it.href ? <Link href={it.href} className="hover:text-ink hover:underline">{it.label}</Link> : <span>{it.label}</span>}
        </span>
      ))}
    </nav>
  );
}

export function PageHeader({ eyebrow, crumbs, title, pill, subtitle, actions, children }: {
  eyebrow?: string; crumbs?: { label: string; href?: string }[]; title: ReactNode; pill?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        {crumbs && <Breadcrumb items={crumbs} />}
        {eyebrow && <p className="font-mono text-xs uppercase tracking-wider text-muted">{eyebrow}</p>}
        <h1 className="flex flex-wrap items-center gap-2.5 font-display text-3xl font-bold">{title}{pill}</h1>
        {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
      </div>
      {actions}
      {children}
    </header>
  );
}

export function Card({ title, note, children, className = "", actions, id }: { title?: string; note?: string; children: ReactNode; className?: string; actions?: ReactNode; id?: string }) {
  return (
    <section id={id} className={`flex flex-col gap-4 rounded-xl border border-line bg-surface p-5 ${className}`}>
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
export function Avatar({ name, size = "size-9 text-xs", src }: { name: string; size?: string; src?: string | null }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
  const hash = [...name].reduce((h, ch) => h + ch.charCodeAt(0), 0);
  // eslint-disable-next-line @next/next/no-img-element
  if (src) return <img src={src} alt="" className={`inline-block shrink-0 rounded-full object-cover ${size}`} />;
  return <span className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${size} ${AVATAR_TONES[hash % AVATAR_TONES.length]}`}>{initials}</span>;
}

// Ícone de cada canal (em vez de só uma bolinha colorida). Traço simples, no mesmo estilo dos outros ícones do painel.
function ChannelIcon({ kind, className }: { kind: string; className: string }) {
  const stroke = { fill: "none" as const, stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (kind === "whatsapp" || kind === "whatsapp_gateway") {
    // Logotipo de verdade (balão + fone), não um ícone genérico de telefone.
    return (
      <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.226 1.36.194 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347M12.05 21.785h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.002-5.45 4.437-9.884 9.889-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.886 9.884M20.463 3.488A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413" />
      </svg>
    );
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
  if (kind === "email") {
    return <svg viewBox="0 0 24 24" className={className} {...stroke} aria-hidden><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>;
  }
  // Messenger e outros: balão de conversa genérico.
  return <svg viewBox="0 0 24 24" className={className} {...stroke} aria-hidden><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" /></svg>;
}

// E-mail não é canal de conversa (não entra em CHANNEL_LABEL/COLOR, que alimentam filtros de contato): só aparece nos passos das máquinas.
const EMAIL_CHANNEL = { label: "E-mail", color: "#e0912f" };
export function ChannelBadge({ kind, short = false }: { kind: string; short?: boolean }) {
  const color = kind === "email" ? EMAIL_CHANNEL.color : CHANNEL_COLOR[kind] ?? "#999";
  const label = kind === "email" ? EMAIL_CHANNEL.label : channelName(kind) ?? kind;
  if (short) {
    return (
      <span className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-full text-white" style={{ background: color }} title={label}>
        <ChannelIcon kind={kind} className="size-[11px]" />
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface px-2 py-0.5 text-xs">
      <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-white" style={{ background: color }}>
        <ChannelIcon kind={kind} className="size-2.5" />
      </span>
      {label}
    </span>
  );
}

// Selo "API oficial": indica só que a integração usa a API oficial da Meta. Não é verificação concedida à conta da empresa e não usa nenhum logotipo da Meta.
// Azul só aqui; o tooltip abre ao passar o mouse ou ao focar pelo teclado, e o texto também está no aria-label.
export function OfficialApiBadge({ label = "API oficial da Meta" }: { label?: string }) {
  return (
    <span role="img" aria-label={label} tabIndex={0} data-official-api className="group relative inline-flex shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[#1d9bf0]/50">
      <svg viewBox="0 0 24 24" className="size-[1.05em] text-[#1d9bf0]" aria-hidden>
        <rect x="4.2" y="4.2" width="15.6" height="15.6" rx="4.6" fill="currentColor" />
        <rect x="4.2" y="4.2" width="15.6" height="15.6" rx="4.6" fill="currentColor" transform="rotate(45 12 12)" />
        <path d="m8.4 12.3 2.5 2.5 4.8-5.1" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs font-normal text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">{label}</span>
    </span>
  );
}

const PILL: Record<string, string> = {
  ok: "bg-ok-soft text-ok", bad: "bg-bad-soft text-bad", warn: "bg-warn-soft text-warn", brand: "bg-accent-soft text-accent-ink", muted: "bg-ground text-muted",
};
export function Pill({ tone = "muted", children }: { tone?: keyof typeof PILL; children: ReactNode }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${PILL[tone]}`}>{children}</span>;
}

// Faixa escura de destaque (urgência/CTA forte) — preto, nunca cor, reaproveitada em NPS/Pesquisas.
export function Darkband({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ink px-5 py-3.5 text-sm text-white">
      <span>{children}</span>
      {action}
    </div>
  );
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
export function NoAccess({ area, moduleOff = false }: { area: string; moduleOff?: boolean }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-6">
      <h1 className="font-display text-xl font-semibold">{area}</h1>
      {moduleOff ? (
        <p className="text-sm text-muted">Este módulo não está ativo para a sua empresa. Para ativar, fale com a equipe Naya.</p>
      ) : (
        <p className="text-sm text-muted">O seu perfil não tem acesso a esta área. Se precisar, peça ao dono do negócio para liberar em Configurações → Usuários e permissões.</p>
      )}
    </div>
  );
}
