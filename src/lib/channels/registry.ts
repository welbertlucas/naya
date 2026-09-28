import type { ChannelAdapter } from "@/lib/channels/adapter";
import { site } from "@/lib/channels/site";
import { telegram } from "@/lib/channels/telegram";
import { whatsapp } from "@/lib/channels/whatsapp";

// Canais com adaptador pronto. Canal novo = um arquivo com a mesma interface + uma linha aqui.
export const ADAPTERS: Record<string, ChannelAdapter> = { telegram, site, whatsapp };
// Canais sem token de bot (o chat do site é da própria Naya).
export const TOKENLESS = new Set(["site"]);
