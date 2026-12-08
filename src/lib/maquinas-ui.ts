// Estado de cada canal da C.1 para as telas de Máquinas (sem servidor: quem chama já leu a tabela channels).
import { CHANNEL_DELIVERY } from "@/lib/automacoes-board";
import { CHANNEL_LABEL } from "@/lib/channels";
import { channelReady, MACHINE_CHANNELS } from "@/lib/maquinas-rules";
import type { ChannelState } from "@/components/machine-form";

const WHATSAPP_BOTH_NOTE = "Sai pelo WhatsApp em que o cliente conversou por último. No oficial (API da Meta) só até 24h depois da última mensagem do cliente; no por QR Code essa regra não existe.";

// O E-mail sempre pode ser escolhido num passo (montar a máquina não depende de domínio); só LIGAR depende do serviço de e-mail.
export function machineChannelStates(channels: { kind: string; status: string; settings?: unknown }[], emailServiceOn = false): ChannelState[] {
  const chat = MACHINE_CHANNELS.map((kind) => {
    const ready = channelReady(channels, kind);
    // WhatsApp (F52): a nota diz por qual via sai. Só o por QR conectado = nota do gateway; o oficial conectado = nota da API.
    const note = !ready ? "Conecte em Configurações › Canais para poder usar."
      : kind === "whatsapp" && !channelReady(channels.filter((c) => c.kind === "whatsapp"), "whatsapp") ? CHANNEL_DELIVERY.whatsapp_gateway.note
      : kind === "whatsapp" && channelReady(channels.filter((c) => c.kind === "whatsapp_gateway"), "whatsapp") ? WHATSAPP_BOTH_NOTE
      : CHANNEL_DELIVERY[kind].note;
    return { kind, label: CHANNEL_LABEL[kind] ?? kind, ready, note };
  });
  return [...chat, {
    kind: "email", label: "E-mail", ready: true, attention: !emailServiceOn, status: emailServiceOn ? "serviço ligado" : "serviço ainda não ligado",
    note: "Envia um template de e-mail da empresa (só para quem não se descadastrou). A máquina só liga com o serviço de e-mail ligado.",
  }];
}
