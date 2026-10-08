import type { ChannelAdapter } from "@/lib/channels/adapter";
import { whatsapp } from "@/lib/channels/whatsapp";
import { whatsappGateway } from "@/lib/channels/whatsapp-gateway";

// Canais com adaptador pronto. Canal novo = um arquivo com a mesma interface + uma linha aqui.
export const ADAPTERS: Record<string, ChannelAdapter> = { whatsapp, whatsapp_gateway: whatsappGateway };
