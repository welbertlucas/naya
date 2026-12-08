import Link from "next/link";
import { Suspense } from "react";
import { ClientNav, DesktopSidebar, MobileMenu } from "@/components/client-nav";
import { NewMessageSound } from "@/components/new-message-sound";
import { WaitingAlert } from "@/components/waiting-alert";
import { ProfileMenu } from "@/components/profile-menu";
import { setViewAs } from "./view-as-actions";
import { EyeIcon, LogoDark } from "@/components/ui";
import { WeatherSlot } from "@/components/weather-slot";
import { OnboardingSlot } from "@/components/onboarding-slot";
import { AlertsSlot } from "@/components/alerts-slot";
import { CommandBar } from "@/components/command-bar";
import { HeaderClock } from "@/components/header-clock";
import { assistantExamples, assistantHelp, assistantPlaceholder } from "@/lib/assistant-examples";
import { isModuleOff } from "@/lib/module-access-data";
import { getClientBySlug, getUser, hasPerm, isStaff, myPerms, realPerms, viewAs } from "@/lib/data";
import { waitingReply } from "@/lib/metrics";
import { createClient } from "@/lib/supabase/server";

// Mesmo desenho do Motriz: menu lateral escuro, barra no topo com o perfil.
export default async function ClientLayout({ children, params }: LayoutProps<"/c/[slug]">) {
  const { slug } = await params;
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  const supabase = await createClient();
  const [perms, staff, waiting, { data: member }, { data: settings }, { data: unread }, real, viewing] = await Promise.all([
    myPerms(client.id), isStaff(), waitingReply(client.id),
    supabase.from("members").select("name").eq("client_id", client.id).eq("user_id", user.id).maybeSingle(),
    supabase.from("client_settings").select("weather_enabled").eq("client_id", client.id).maybeSingle(),
    supabase.rpc("team_unread", { target: client.id }),
    realPerms(client.id), viewAs(client.id),
  ]);
  // "Ver como": só para o dono (ou equipe Naya), com os perfis da empresa.
  const { data: roles } = real.includes("*") ? await supabase.from("roles").select("id, name").eq("client_id", client.id).order("name") : { data: null };
  // A barra "Peça para a Naya" só sugere agenda para quem usa a Agenda (módulo liberado e já com agendamentos); as demais sugestões não dependem dela.
  const agendaOn = !(await isModuleOff(client.id, "agenda", "ui:barra")) && ((await supabase.from("appointments").select("id", { count: "exact", head: true }).eq("client_id", client.id).limit(1)).count ?? 0) > 0;
  const barra = { examples: assistantExamples(agendaOn), help: assistantHelp(agendaOn) };
  const bell = () => <Suspense fallback={null}><AlertsSlot clientId={client.id} slug={slug} perms={perms} /></Suspense>;
  // "top": primeira linha da barra do celular (abaixo de 640px, ao lado do sino); "bar": ao lado da busca (a partir de 640px). Enquanto a previsão carrega, reserva o lugar com um bloco discreto para a
  // busca não mudar de largura quando ela chegar (só quando há previsão a mostrar: ligada e com cidade).
  const weatherOn = settings?.weather_enabled ?? true;
  const weather = (mode?: "bar" | "top") => (
    <Suspense fallback={mode && weatherOn && client.city ? <div aria-hidden className={`${mode === "top" ? "w-12" : "w-[4.75rem]"} shrink-0 animate-pulse rounded-xl bg-side-hover`} /> : null}>
      <WeatherSlot slug={slug} city={client.city} enabled={weatherOn} compact={mode === "bar"} top={mode === "top"} />
    </Suspense>
  );
  const meta = (user.user_metadata ?? {}) as { full_name?: string; avatar_url?: string };
  const realName = meta.full_name || member?.name || null;
  const profile = {
    name: realName ?? "Defina seu nome",
    hasName: !!realName,
    role: viewing ? `Vendo como: ${viewing.name}` : staff ? "Equipe Naya" : real.includes("*") ? "Dono do negócio" : "Equipe",
    viewAs: roles ? { slug, roles, current: viewing?.roleId ?? null } : null,
    avatar: meta.avatar_url ?? null,
    companyName: client.name,
    links: {
      settings: hasPerm(perms, "configuracoes") ? `/c/${slug}/configuracoes` : null,
      billing: hasPerm(perms, "configuracoes") ? `/c/${slug}/assinatura` : null,
      onboarding: hasPerm(perms, "configuracoes") ? `/c/${slug}/primeiros-passos` : null,
      switchTo: staff ? { href: "/painel", label: "Painel Naya (todas as empresas)" } : null,
    },
  };
  const onboarding = hasPerm(perms, "configuracoes") ? <Suspense fallback={null}><OnboardingSlot client={client} /></Suspense> : null;
  const teamUnread = ((unread ?? []) as { unread: number }[]).reduce((sum, r) => sum + Number(r.unread), 0);
  // Chat da equipe agora mora em Conversas: as mensagens novas dele somam no selo de Conversas (quem não tem acesso a Conversas ainda vê o selo no item próprio).
  const badges: Record<string, number> = {
    ...(waiting.length + teamUnread ? { "/conversas": waiting.length + (hasPerm(perms, "conversas") ? teamUnread : 0) } : {}),
    ...(teamUnread && !hasPerm(perms, "conversas") ? { "/equipe": teamUnread } : {}),
  };
  const clientBox = staff ? (
    <Link href="/painel" className="flex flex-col gap-0.5 rounded-xl border border-side-line bg-side-hover px-3 py-2.5 text-side-ink">
      <span className="font-medium">{client.name}</span>
      <span className="text-xs text-side-muted">Trocar de empresa</span>
    </Link>
  ) : (
    <div className="px-2.5 font-medium text-side-ink">{client.name}</div>
  );

  const viewBar = viewing ? (
    <form action={setViewAs} className="flex flex-wrap items-center justify-center gap-2 bg-warn px-4 py-1.5 text-sm text-white">
      <input type="hidden" name="slug" value={slug} />
      <span className="flex items-center gap-1.5"><EyeIcon /> Você está vendo o sistema como <b>{viewing.name}</b>. Menus, telas e alertas seguem esse perfil; salvar e apagar seguem as suas permissões.</span>
      <button className="rounded-full bg-white/20 px-3 py-0.5 font-medium hover:bg-white/30">Voltar para a minha visão</button>
    </form>
  ) : null;
  return (
    <>
    {viewBar}
    {hasPerm(perms, "conversas") && <NewMessageSound slug={slug} />}
    {hasPerm(perms, "conversas") && <WaitingAlert slug={slug} />}
    <div data-app-shell className="flex min-h-screen flex-col lg:flex-row">
      {/* Celular e tablet: barra no topo com menu recolhido */}
      <header className="side-scope sticky top-0 z-30 flex flex-col gap-3 border-b border-side-line bg-side px-4 py-3 text-side-text lg:hidden">
        <div className="flex items-center gap-2 min-[400px]:gap-3">
          <MobileMenu>
            <div className="flex flex-col gap-4">
              {clientBox}
              {onboarding}
              <ClientNav slug={slug} perms={perms} badges={badges} />
            </div>
          </MobileMenu>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <LogoDark />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <div className="contents sm:hidden">{weather("top")}</div>
            {bell()}
            <ProfileMenu {...profile} />
          </div>
        </div>
        <div className="w-full">
          <CommandBar slug={slug} placeholder="Peça para a Naya" {...barra} trailing={<div className="hidden sm:contents">{weather("bar")}</div>} />
        </div>
      </header>

      {/* Computador: menu lateral (recolhível); o perfil mora no canto de baixo dela agora. */}
      <DesktopSidebar slug={slug} perms={perms} badges={badges} logo={<LogoDark />} clientBox={clientBox} onboarding={onboarding} profile={profile} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-20 hidden border-b border-line bg-ground/90 px-10 py-3 backdrop-blur lg:block">
          <div className="flex items-center justify-end gap-3">
            <div className="min-w-0 flex-1"><CommandBar slug={slug} placeholder={assistantPlaceholder(agendaOn)} {...barra} /></div>
            {weather()}
            <HeaderClock timezone={client.timezone} />
            {bell()}
          </div>
        </div>
        {client.demo && (
          <div className="border-b border-line bg-accent-soft px-4 py-2 text-center text-sm text-accent-ink sm:px-10">
            Empresa de exemplo: os clientes, conversas e números são fictícios, para você conhecer o sistema.
          </div>
        )}
        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-10 lg:py-8">{children}</main>
      </div>
    </div>
    </>
  );
}
