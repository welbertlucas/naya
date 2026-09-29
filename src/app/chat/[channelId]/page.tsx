import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ChatWindow } from "@/components/site-chat";
import { createAdminClient } from "@/lib/supabase/admin";

// Janela do chat do site (abre dentro do site da empresa, pelo código de uma linha).
// Só funciona nos sites autorizados em Configurações → Canais (confere de onde a janela foi aberta).
export default async function SiteChat({ params }: PageProps<"/chat/[channelId]">) {
  const { channelId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(channelId)) notFound();
  const db = createAdminClient();
  const { data: channel } = await db.from("channels").select("id, client_id, status, active, settings, clients:clients!channels_client_id_fkey(name)").eq("id", channelId).eq("kind", "site").maybeSingle();
  if (!channel) notFound();
  const settings = (channel.settings ?? {}) as { allowed_sites?: string[]; color?: string; title?: string; prechat?: boolean };
  const { data: cs } = await db.from("client_settings").select("assistant_name").eq("client_id", channel.client_id).maybeSingle();
  const company = (channel.clients as unknown as { name: string } | null)?.name ?? "";

  const h = await headers();
  const from = (() => { try { return new URL(h.get("referer") ?? "").hostname; } catch { return ""; } })();
  const own = (h.get("host") ?? "").split(":")[0];
  const allowed = (settings.allowed_sites ?? []).map((s) => s.toLowerCase());
  const ok = !allowed.length || !from || from === own || allowed.some((a) => from === a || from.endsWith(`.${a}`));
  const off = !channel.active || channel.status !== "conectado";

  return (
    <main className="h-dvh bg-surface">
      {off || !ok ? (
        <p className="grid h-full place-items-center p-6 text-center text-sm text-muted">
          {off ? "Este chat está desativado no momento." : "Este chat não está autorizado neste site."}
        </p>
      ) : (
        <ChatWindow channelId={channel.id} company={company} assistant={cs?.assistant_name ?? "Naya"} color={settings.color ?? "#6d4aff"} title={settings.title ?? null} prechat={!!settings.prechat} />
      )}
    </main>
  );
}
