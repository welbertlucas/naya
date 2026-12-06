import { GatewayConnectButton, GatewayRebuildButton, RISK_NOTICE, type ConnectAction } from "@/components/gateway-connect-dialog";
import { GatewayDisconnectButton, type DisconnectAction } from "@/components/gateway-disconnect-button";
import { AI_REPLY_TEXT, GatewayPresenceToggle, type PresenceAction } from "@/components/gateway-presence-toggle";
import { ChannelBadge, Pill } from "@/components/ui";

// Card "WhatsApp API não oficial" (F44; o nome técnico segue sendo gateway), separado do WhatsApp oficial. Mostra só o estado e a ação; nada de credencial, segredo ou endereço do gateway.
export type GatewayStatus = "desconectado" | "aguardando_qr" | "conectado" | "erro";
type ChannelRow = { id: string; kind: string; name: string; status: string; settings?: unknown };
type InstanceRow = { channel_id: string; status: string; connected_at?: string | null };
export type GatewayCardData = { id: string; status: GatewayStatus; connectedAt: string | null };

const LABEL: Record<GatewayStatus, string> = { desconectado: "Desconectado", aguardando_qr: "Aguardando conexão", conectado: "WhatsApp conectado", erro: "Com erro" };
const TONE: Record<GatewayStatus, "ok" | "bad" | "warn"> = { desconectado: "bad", aguardando_qr: "warn", conectado: "ok", erro: "bad" };
const DOT: Record<GatewayStatus, string> = { desconectado: "bg-bad", aguardando_qr: "bg-warn", conectado: "bg-ok", erro: "bg-bad" };
const isEnsaio = (s: unknown) => !!s && typeof s === "object" && (s as Record<string, unknown>).f44_ensaio === true;

// O canal do card: o mais antigo whatsapp_gateway que não é de ensaio (a mesma regra do provisionamento). O estado vem de gateway_instances (fonte da verdade);
// sem linha, cai no espelho do canal. O canal oficial (kind "whatsapp") nunca entra aqui.
export function pickGatewayCard(channels: ChannelRow[], instances: InstanceRow[]): GatewayCardData | null {
  const c = channels.filter((x) => x.kind === "whatsapp_gateway" && !isEnsaio(x.settings))[0];
  if (!c) return null;
  const inst = instances.find((i) => i.channel_id === c.id);
  const raw = inst?.status ?? c.status;
  return { id: c.id, status: (raw in LABEL ? raw : "desconectado") as GatewayStatus, connectedAt: inst?.connected_at ?? null };
}

// "Conectado agora" (até 2 min) ou "Conectado desde 07/10 22:24" (horário de Brasília).
export function connectedSince(iso: string | null, now = Date.now()): string | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return null;
  if (now - t < 2 * 60_000) return "Conectado agora";
  const d = new Date(t).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "");
  return `Conectado desde ${d}`;
}

export function GatewayChannelCard({ slug, card, phone = null, connect, disconnect, now, credentialUnavailable = false, rebuild, rebuildAvailable = true, presence, aiReply }: {
  slug: string; card: GatewayCardData | null; phone?: string | null; connect: ConnectAction; disconnect: DisconnectAction; now?: number;
  credentialUnavailable?: boolean; rebuild?: ConnectAction; rebuildAvailable?: boolean; // rebuildAvailable: o servidor tem o gateway configurado (só um sim/não; nenhum valor sai do servidor)
  aiReply?: { enabled: boolean; action: PresenceAction }; // F55 (a): "A Naya responde neste WhatsApp" (valor do banco); sem ela, o card não mostra o controle
  presence?: { enabled: boolean; action: PresenceAction }; // opção "Mostrar digitando/gravando antes de responder" (valor do banco); sem ela, o card não mostra o controle
  // credencial ausente/ilegível: no lugar de Conectar/Desconectar (que não conseguem funcionar sem ela), "Refazer conexão"
}) {
  const status: GatewayStatus = card?.status ?? "desconectado";
  const since = status === "conectado" ? connectedSince(card?.connectedAt ?? null, now) : null;
  return (
    <details open={status !== "conectado"} data-channel="whatsapp_gateway" data-status={status} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3.5">
      <summary className="flex cursor-pointer flex-wrap items-center gap-3">
        <span className="font-display text-base font-semibold">WhatsApp API não oficial</span>
        <ChannelBadge kind="whatsapp_gateway" />
        <Pill tone={TONE[status]}><span aria-hidden className={`mr-1.5 inline-block size-2 rounded-full ${DOT[status]}`} />{LABEL[status]}</Pill>
      </summary>
      <p className="text-sm text-muted">Conecte um WhatsApp usando um aparelho celular.</p>
      {credentialUnavailable && card && rebuild ? (
        <div className="flex flex-col gap-2" data-recovery="credencial-indisponivel">
          <p role="alert" className="text-sm text-bad">A Naya não consegue usar a credencial desta conexão{status === "conectado" ? ", por isso o WhatsApp aparece como conectado mas não envia nem desconecta" : ""}. É preciso refazer a conexão.</p>
          {rebuildAvailable ? (
            <>
              <p className="text-xs text-muted">{RISK_NOTICE}</p>
              <GatewayRebuildButton slug={slug} rebuild={rebuild} />
            </>
          ) : (
            <p role="status" data-recovery="gateway-nao-configurado" className="text-sm">A conexão do WhatsApp pelo celular não está configurada neste ambiente, então não dá para refazê-la por aqui. Fale com a equipe Naya.</p>
          )}
        </div>
      ) : status === "conectado" && card ? (
        <div className="flex flex-col gap-2">
          {phone && <p className="text-sm"><span className="text-muted">Número:</span> <span className="font-medium">{phone}</span></p>}
          {since && <p className="text-sm text-muted">{since}</p>}
          <GatewayDisconnectButton channelId={card.id} disconnect={disconnect} />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {status === "aguardando_qr" && <p className="text-sm">Escaneie o QR Code com o WhatsApp.</p>}
          <p className="text-xs text-muted">{RISK_NOTICE}</p>
          <GatewayConnectButton slug={slug} connect={connect} label={status === "aguardando_qr" ? "Mostrar QR Code" : status === "erro" ? "Reconectar" : "Conectar WhatsApp"} />
        </div>
      )}
      {card && aiReply && <GatewayPresenceToggle channelId={card.id} enabled={aiReply.enabled} action={aiReply.action} text={AI_REPLY_TEXT} kind="ai-reply" />}
      {card && presence && <GatewayPresenceToggle channelId={card.id} enabled={presence.enabled} action={presence.action} />}
    </details>
  );
}
