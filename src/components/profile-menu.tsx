"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { setViewAs } from "@/app/c/[slug]/view-as-actions";
import { signOut } from "@/app/login/actions";
import { ChecklistIcon, EyeIcon, GearIcon, KeyIcon, LogoutIcon, PersonIcon, ReceiptIcon, SwitchIcon } from "@/components/ui";

function Avatar({ src, initials, size }: { src: string | null; initials: string; size: string }) {
  return src
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={src} alt="" className={`${size} rounded-full object-cover`} />
    : <span className={`${size} grid place-items-center rounded-full bg-accent text-sm font-bold text-white`}>{initials}</span>;
}

export type ProfileLinks = { settings: string | null; billing: string | null; onboarding: string | null; switchTo: { href: string; label: string } | null };

// Perfil no canto de cima: foto (ou iniciais) e o menu da conta.
export type ViewAsOptions = { slug: string; roles: { id: string; name: string }[]; current: string | null };

export function ProfileMenu({ name, hasName, role, avatar, links, viewAs, openUp, collapsed, companyName }: {
  name: string; hasName: boolean; role: string; avatar: string | null; links: ProfileLinks; viewAs?: ViewAsOptions | null;
  // No canto de baixo do menu lateral, o balão abre para cima em vez de para baixo.
  openUp?: boolean; collapsed?: boolean;
  // No celular, o nome da empresa não cabe sempre na barra de cima: aparece aqui, só quando abre o menu.
  companyName?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, []);
  const initials = hasName ? name.replace(/^(Dra?\.?\s)/, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() : "?";
  const item = "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm hover:bg-ground";
  return (
    <div ref={box} className={`relative shrink-0 ${openUp ? "w-full" : ""}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Minha conta"
        className={`flex items-center gap-2 rounded-full p-0.5 pr-2 hover:bg-side-hover ${openUp && !collapsed ? "w-full" : ""}`}>
        <Avatar src={avatar} initials={initials} size="size-9" />
        {!collapsed && <span className={`truncate text-sm ${openUp ? "inline" : "hidden xl:inline max-w-32"}`}>{hasName ? name.split(" ")[0] : "Minha conta"}</span>}
        {!collapsed && <svg width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className={openUp ? "ml-auto shrink-0" : "hidden xl:inline"}><path d="M5 8l5 5 5-5" /></svg>}
      </button>
      {open && (
        <div className={`absolute z-50 w-72 rounded-xl border border-line bg-surface p-2 text-ink shadow-xl ${openUp ? "bottom-full left-0 mb-2" : "right-0 top-full mt-2"}`}>
          <div className="flex items-center gap-3 border-b border-line px-2 pb-3 pt-1">
            <Avatar src={avatar} initials={initials} size="size-11" />
            <span className="min-w-0">
              {companyName && <span className="block truncate text-xs font-medium text-muted">{companyName}</span>}
              {hasName ? <b className="block truncate">{name}</b> : <a href="/conta" className="block text-sm font-semibold text-accent hover:underline">Defina seu nome</a>}
              <span className="text-xs text-muted">{role}</span>
            </span>
          </div>
          <nav className="flex flex-col py-1" onClick={() => setOpen(false)}>
            <Link href="/conta" className={item}><PersonIcon /> Minha conta e foto</Link>
            <Link href="/conta/senha" className={item}><KeyIcon /> Alterar senha</Link>
            {links.settings && <Link href={links.settings} className={item}><GearIcon /> Configurações</Link>}
            {links.billing && <Link href={links.billing} className={item}><ReceiptIcon /> Assinatura e faturas</Link>}
            {links.onboarding && <Link href={links.onboarding} className={item}><ChecklistIcon /> Primeiros passos</Link>}
            {links.switchTo && <Link href={links.switchTo.href} className={item}><SwitchIcon /> {links.switchTo.label}</Link>}
          </nav>
          {viewAs && (
            <form action={setViewAs} className="flex flex-col gap-1.5 border-t border-line px-2 py-2">
              <input type="hidden" name="slug" value={viewAs.slug} />
              <label className="flex items-center gap-1.5 text-xs text-muted" htmlFor="ver-como"><EyeIcon /> Ver o sistema como (para testar os perfis)</label>
              <div className="flex gap-2">
                <select id="ver-como" name="role_id" defaultValue={viewAs.current ?? ""} className="min-w-0 flex-1 rounded-lg border border-line bg-ground px-2 py-1.5 text-sm">
                  <option value="">Eu mesmo (dono)</option>
                  {viewAs.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
                <button className="rounded-lg bg-accent px-3 text-sm font-medium text-white">Ver</button>
              </div>
            </form>
          )}
          <form action={signOut} className="border-t border-line pt-1">
            <button className={`${item} w-full text-left text-bad`}><LogoutIcon /> Sair</button>
          </form>
        </div>
      )}
    </div>
  );
}
