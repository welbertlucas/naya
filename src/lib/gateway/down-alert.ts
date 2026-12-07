import "server-only";
import { sendEmail } from "@/lib/email";
import { channelsUrl, DOWN_ALERT_AFTER_MIN, DOWN_ALERT_LIMIT, downAlertSubject, downSinceLabel, renderDownAlertEmail } from "@/lib/gateway/down-alert-rules";
import { createAdminClient } from "@/lib/supabase/admin";

type Db = ReturnType<typeof createAdminClient>;
// sent: quedas avisadas; skipped: sem destinatário marcado (fica para a próxima rodada); failed: nenhum e-mail aceito ou erro de banco.
export type DownAlertResult = { due: number; sent: number; skipped: number; failed: number };

// F47 (fatia 2): e-mail para quem marcou "Aviso de WhatsApp desconectado" (members.gateway_alert) quando um WhatsApp por QR está fora do ar há mais de
// DOWN_ALERT_AFTER_MIN minutos. Um aviso por queda: down_alert_at é reivindicado por troca condicional ANTES do envio (duas rodadas nunca mandam duas vezes)
// e a chave de idempotência do Resend é por instância + início da queda. Se nenhum e-mail sair só por erro temporário, a reivindicação é desfeita.
// Tudo filtrado por client_id; só canais ativos, de empresas que não são demonstração e que não são o canal de ensaio. Nunca lança.
export async function sendGatewayDownAlerts(db: Db = createAdminClient(), now = new Date()): Promise<DownAlertResult> {
  const out: DownAlertResult = { due: 0, sent: 0, skipped: 0, failed: 0 };
  const cutoff = new Date(now.getTime() - DOWN_ALERT_AFTER_MIN * 60000).toISOString();
  const { data: rows, error } = await db.from("gateway_instances").select("id, client_id, channel_id, down_since")
    .neq("status", "conectado").not("down_since", "is", null).is("down_alert_at", null).lte("down_since", cutoff).order("down_since").limit(DOWN_ALERT_LIMIT);
  if (error) throw new Error(`erro ao listar quedas do gateway: ${error.code ?? "desconhecido"}`);
  if (!rows?.length) return out;

  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  for (const r of rows) {
    const clientId = r.client_id as string;
    try {
      const [{ data: ch }, { data: client }] = await Promise.all([
        db.from("channels").select("id, name, settings, active, kind").eq("id", r.channel_id).eq("client_id", clientId).maybeSingle(),
        db.from("clients").select("id, slug, name, timezone, demo").eq("id", clientId).maybeSingle(),
      ]);
      const ensaio = !!ch?.settings && typeof ch.settings === "object" && (ch.settings as Record<string, unknown>).f44_ensaio === true;
      if (!ch || !client || !ch.active || ch.kind !== "whatsapp_gateway" || ensaio || client.demo) continue;
      out.due++;
      const { data: people } = await db.from("members").select("user_id, email").eq("client_id", clientId).eq("gateway_alert", true);
      const emails = await Promise.all((people ?? []).map(async (p) => {
        if (String(p.email ?? "").includes("@")) return String(p.email);
        // Cadastros antigos não têm o e-mail na empresa (members.email): usa o e-mail de login da própria pessoa (só o dela, pelo user_id deste membro).
        const { data } = await db.auth.admin.getUserById(p.user_id as string).catch(() => ({ data: null }));
        return data?.user?.email ?? "";
      }));
      const to = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))];
      if (!to.length) { out.skipped++; continue; } // ninguém marcado: confere de novo na próxima rodada (quem marcar durante a queda ainda recebe)

      const claimedAt = now.toISOString();
      const { data: claimed, error: claimErr } = await db.from("gateway_instances").update({ down_alert_at: claimedAt })
        .eq("id", r.id).eq("client_id", clientId).is("down_alert_at", null).eq("down_since", r.down_since).neq("status", "conectado").select("id");
      if (claimErr) { out.failed++; continue; }
      if (!claimed?.length) continue; // outra rodada avisou, ou a conexão voltou no meio

      const html = renderDownAlertEmail({ clientName: client.name, channelName: ch.name, since: downSinceLabel(r.down_since as string, client.timezone), url: channelsUrl(site, client.slug) });
      const key = `naya-gateway-caiu-${r.id}-${new Date(r.down_since as string).getTime()}`;
      let ok = 0;
      let transientOnly = true;
      for (const addr of to) {
        const res = await sendEmail(addr, downAlertSubject(client.name), html, { idempotencyKey: `${key}-${addr}` });
        if (res.ok) ok++;
        else if (!res.transient && !res.quota) transientOnly = false;
      }
      if (ok) { out.sent++; continue; }
      out.failed++;
      if (transientOnly) { // só erro temporário ou cota: devolve a vez para a próxima rodada
        await db.from("gateway_instances").update({ down_alert_at: null }).eq("id", r.id).eq("client_id", clientId).eq("down_alert_at", claimedAt);
      }
    } catch (e) {
      out.failed++;
      console.error("gateway-aviso: exceção ao avisar queda", r.channel_id, e instanceof Error ? e.name : "erro"); // só o id do canal e o tipo do erro
    }
  }
  return out;
}
