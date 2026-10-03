// Estado de cada canal da C.1 para as telas de Máquinas (sem servidor: quem chama já leu a tabela channels).
import { CHANNEL_DELIVERY } from "@/lib/automacoes-board";
import { CHANNEL_LABEL } from "@/lib/channels";
import { channelReady, MACHINE_CHANNELS } from "@/lib/maquinas-rules";
import type { ChannelState } from "@/components/machine-form";

export function machineChannelStates(channels: { kind: string; status: string }[]): ChannelState[] {
  return MACHINE_CHANNELS.map((kind) => {
    const ready = channelReady(channels, kind);
    return { kind, label: CHANNEL_LABEL[kind] ?? kind, ready, note: ready ? CHANNEL_DELIVERY[kind].note : "Conecte em Configurações → Canais para poder usar." };
  });
}
