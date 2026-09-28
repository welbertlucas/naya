import type { ChannelAdapter } from "@/lib/channels/adapter";
import { telegram } from "@/lib/channels/telegram";

// Canais com adaptador pronto. Canal novo = um arquivo com a mesma interface + uma linha aqui.
export const ADAPTERS: Record<string, ChannelAdapter> = { telegram };
