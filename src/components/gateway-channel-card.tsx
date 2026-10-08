import { GatewayConnectButton, RISK_NOTICE, type ConnectAction } from "@/components/gateway-connect-dialog";
import { ChannelBadge, Pill } from "@/components/ui";

// Card "WhatsApp Gateway" (F44), separado do WhatsApp oficial. Mostra só o estado e a ação; nada de credencial, segredo ou endereço do gateway.
export type GatewayStatus = "desconectado" | "aguardando_qr" | "conectado" | "erro";
type ChannelRow = { id: string; kind: string; name: string; status: string; settings?: unknown };
type InstanceRow = { channel_id: string; status: string };

const LABEL: Record<GatewayStatus, string> = { desconectado: "Desconectado", aguardando_qr: "Aguardando conexão", conectado: "Conectado", erro: "Com erro" };
const TONE: Record<GatewayStatus, "ok" | "bad" | "muted"> = { desconectado: "muted", aguardando_qr: "muted", conectado: "ok", erro: "bad" };
const isEnsaio = (s: unknown) => !!s && typeof s === "object" && (s as Record<string, unknown>).f44_ensaio === true;

// O canal do card: o mais antigo whatsapp_gateway que não é de ensaio (a mesma regra do provisionamento). O estado vem de gateway_instances (fonte da verdade);
// sem linha, cai no espelho do canal. O canal oficial (kind "whatsapp") nunca entra aqui.
export function pickGatewayCard(channels: ChannelRow[], instances: InstanceRow[]): { id: string; status: GatewayStatus } | null {
  const c = channels.filter((x) => x.kind === "whatsapp_gateway" && !isEnsaio(x.settings))[0];
  if (!c) return null;
  const raw = instances.find((i) => i.channel_id === c.id)?.status ?? c.status;
  return { id: c.id, status: (raw in LABEL ? raw : "desconectado") as GatewayStatus };
}

export function GatewayChannelCard({ slug, card, connect }: { slug: string; card: { id: string; status: GatewayStatus } | null; connect: ConnectAction }) {
  return (
    <details open={card?.status !== "conectado"} data-channel="whatsapp_gateway" className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3.5">
      <summary className="flex cursor-pointer flex-wrap items-center gap-3">
        <span className="font-display text-base font-semibold">WhatsApp Gateway</span>
        <ChannelBadge kind="whatsapp_gateway" />
        {card ? <Pill tone={TONE[card.status]}>{LABEL[card.status]}</Pill> : <Pill>Não conectado</Pill>}
      </summary>
      <p className="text-sm text-muted">Conecte um WhatsApp usando um aparelho celular.</p>
      <p className="text-xs text-muted">{RISK_NOTICE}</p>
      {card?.status !== "conectado" && <GatewayConnectButton slug={slug} connect={connect} label={card ? "Reconectar" : "Conectar WhatsApp"} />}
    </details>
  );
}
