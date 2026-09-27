"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { signOut } from "@/app/login/actions";

function Avatar({ src, initials, size }: { src: string | null; initials: string; size: string }) {
  return src
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={src} alt="" className={`${size} rounded-full object-cover`} />
    : <span className={`${size} grid place-items-center rounded-full bg-accent text-sm font-bold text-white`}>{initials}</span>;
}

export type ProfileLinks = { settings: string | null; onboarding: string | null; switchTo: { href: string; label: string } | null };

// Perfil no canto de cima: foto (ou iniciais) e o menu da conta.
export function ProfileMenu({ name, hasName, role, avatar, links, dark }: { name: string; hasName: boolean; role: string; avatar: string | null; links: ProfileLinks; dark?: boolean }) {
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
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Minha conta"
        className={`flex items-center gap-2 rounded-full p-0.5 pr-2 ${dark ? "text-white" : "hover:bg-ground"}`}>
        <Avatar src={avatar} initials={initials} size="size-9" />
        <span className="hidden max-w-32 truncate text-sm xl:inline">{hasName ? name.split(" ")[0] : "Minha conta"}</span>
        <svg width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="hidden xl:inline"><path d="M5 8l5 5 5-5" /></svg>
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-line bg-surface p-2 text-ink shadow-xl">
          <div className="flex items-center gap-3 border-b border-line px-2 pb-3 pt-1">
            <Avatar src={avatar} initials={initials} size="size-11" />
            <span className="min-w-0">{hasName ? <b className="block truncate">{name}</b> : <a href="/conta" className="block text-sm font-semibold text-accent hover:underline">Defina seu nome</a>}<span className="text-xs text-muted">{role}</span></span>
          </div>
          <nav className="flex flex-col py-1" onClick={() => setOpen(false)}>
            <Link href="/conta" className={item}>👤 Minha conta e foto</Link>
            <Link href="/conta/senha" className={item}>🔑 Alterar senha</Link>
            {links.settings && <Link href={links.settings} className={item}>⚙️ Configurações</Link>}
            
            {links.onboarding && <Link href={links.onboarding} className={item}>🚀 Primeiros passos</Link>}
            {links.switchTo && <Link href={links.switchTo.href} className={item}>🔁 {links.switchTo.label}</Link>}
          </nav>
          <form action={signOut} className="border-t border-line pt-1">
            <button className={`${item} w-full text-left text-bad`}>↩ Sair</button>
          </form>
        </div>
      )}
    </div>
  );
}
