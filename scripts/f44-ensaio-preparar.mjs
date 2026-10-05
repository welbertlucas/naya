// Prepara o canal de ENSAIO do WhatsApp pelo gateway (F44) na empresa de teste. Roda no computador do dono, nunca em produção.
// Uso (o token da instância vem do ambiente; nada é impresso além do id do canal):
//   set -a; . /tmp/naya-ensaio/.env; set +a
//   F44_GATEWAY_INSTANCE=ensaio1 F44_GATEWAY_INSTANCE_TOKEN="$INSTANCE_TOKEN" node --conditions=react-server scripts/f44-ensaio-preparar.mjs
// Variáveis: F44_ENSAIO=1, F44_ENSAIO_CLIENT_ID (empresa de teste), F44_ENSAIO_SECRET, F44_GATEWAY_URL (padrão http://127.0.0.1:8080),
// F44_GATEWAY_INSTANCE, F44_GATEWAY_INSTANCE_TOKEN, NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SECRET_KEY (as mesmas do .env.local do app).
import fs from "node:fs";
import { register } from "node:module";
import { createClient } from "@supabase/supabase-js";

// Os módulos de src/ usam o atalho "@/..." (alias do projeto), que o Node puro não conhece: registra um resolvedor mínimo
// ("@/x" -> src/x.ts) antes de importar. Os imports abaixo são dinâmicos de propósito (os estáticos rodariam antes do registro).
const SRC = new URL("../src/", import.meta.url).href;
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith("@/") ? ${JSON.stringify(SRC)} + s.slice(2) + ".ts" : s, c); }`), import.meta.url);
const { encrypt } = await import("../src/lib/secrets.ts");
const { ensaioConfig } = await import("../src/lib/f44-ensaio.ts");
const { buildEnsaioChannel } = await import("../src/lib/f44-ensaio-prep.ts");

if (fs.existsSync(new URL("../.env.local", import.meta.url))) process.loadEnvFile(new URL("../.env.local", import.meta.url));
const fail = (msg) => { console.error(msg); process.exit(1); };

const cfg = ensaioConfig();
if (!cfg) fail("Ensaio desligado: precisa de F44_ENSAIO=1, ambiente diferente de production, F44_ENSAIO_CLIENT_ID (uuid) e F44_ENSAIO_SECRET (24+ caracteres).");
const prep = buildEnsaioChannel({
  clientId: cfg.clientId, baseUrl: process.env.F44_GATEWAY_URL ?? "http://127.0.0.1:8080",
  instance: process.env.F44_GATEWAY_INSTANCE ?? "", token: process.env.F44_GATEWAY_INSTANCE_TOKEN ?? "",
}, cfg);
if (!prep.ok) fail(prep.error);

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: client } = await db.from("clients").select("id, name").eq("id", cfg.clientId).maybeSingle();
if (!client) fail("Empresa de teste não encontrada.");
console.log(`Empresa de teste: ${client.name}`);

const { data: existing } = await db.from("channels").select("id").eq("kind", "whatsapp_gateway").eq("external_id", prep.channel.external_id).maybeSingle();
const saved = existing
  ? await db.from("channels").update(prep.channel).eq("id", existing.id).eq("client_id", cfg.clientId).select("id").single()
  : await db.from("channels").insert(prep.channel).select("id").single();
if (saved.error || !saved.data) fail("Não foi possível gravar o canal.");
const channelId = saved.data.id;

const secret = await db.from("secrets").upsert(
  { client_id: cfg.clientId, owner_kind: "channel", owner_id: channelId, name: "bot_token", value_enc: encrypt(prep.credentialJson), updated_at: new Date().toISOString() },
  { onConflict: "client_id,owner_kind,owner_id,name" },
);
if (secret.error) fail("Não foi possível gravar a credencial.");

console.log(`Canal de ensaio pronto. channelId: ${channelId}`);
console.log(`Endereço do webhook (use no receptor): http://127.0.0.1:3000/api/webhooks/gateway-ensaio/${channelId}`);
