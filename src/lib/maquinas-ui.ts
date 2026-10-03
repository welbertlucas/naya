// Estado de cada canal da C.1 para as telas de Máquinas (sem servidor: quem chama já leu a tabela channels).
import { CHANNEL_DELIVERY } from "@/lib/automacoes-board";
import { CHANNEL_LABEL } from "@/lib/channels";
import { channelReady, MACHINE_CHANNELS } from "@/lib/maquinas-rules";
import type { ChannelState } from "@/components/machine-form";

// O E-mail sempre pode ser escolhido num passo (montar a máquina não depende de domínio); só LIGAR depende do serviço de e-mail.
export function machineChannelStates(channels: { kind: string; status: string }[], emailServiceOn = false): ChannelState[] {
  const chat = MACHINE_CHANNELS.map((kind) => {
    const ready = channelReady(channels, kind);
    return { kind, label: CHANNEL_LABEL[kind] ?? kind, ready, note: ready ? CHANNEL_DELIVERY[kind].note : "Conecte em Configurações → Canais para poder usar." };
  });
  return [...chat, {
    kind: "email", label: "E-mail", ready: true, attention: !emailServiceOn, status: emailServiceOn ? "serviço ligado" : "serviço ainda não ligado",
    note: "Envia um template de e-mail da empresa (só para quem não se descadastrou). A máquina só liga com o serviço de e-mail ligado.",
  }];
}
