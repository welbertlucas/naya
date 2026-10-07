// F44 (Fatia 1): cria uma instância NOVA na Evolution local e a registra na empresa de teste (canal + credencial cifrada + gateway_instances).
// Roda no computador do dono, nunca em produção. Não imprime segredos. Recusa "ensaio1" (instância anterior, que fica intacta).
// Uso: node --conditions=react-server scripts/f44-gateway-criar-instancia.mjs ensaio2
// Lê F44_* e as chaves do Supabase do .env.local, e a chave global da Evolution (AUTHENTICATION_API_KEY) de /tmp/naya-ensaio/.env (só em memória).
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { register } from "node:module";
import { createClient } from "@supabase/supabase-js";

const SRC = new URL("../src/", import.meta.url).href;
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith("@/") ? ${JSON.stringify(SRC)} + s.slice(2) + ".ts" : s, c); }`), import.meta.url);
const { encrypt } = await import("../src/lib/secrets.ts");
const { ensaioConfig } = await import("../src/lib/f44-ensaio.ts");
const { buildEnsaioChannel } = await import("../src/lib/f44-ensaio-prep.ts");
const { evolutionDriver } = await import("../src/lib/gateway/evolution.ts");
const { createInstance } = evolutionDriver;

if (fs.existsSync(new URL("../.env.local", import.meta.url))) process.loadEnvFile(new URL("../.env.local", import.meta.url));
const fail = (msg) => { console.error(msg); process.exit(1); };

const instance = process.argv[2] ?? "";
if (!/^[A-Za-z0-9_-]{1,64}$/.test(instance)) fail("Informe o nome da instância (ex.: ensaio2).");
if (instance === "ensaio1") fail("ensaio1 é a instância anterior e não pode ser alterada.");
const cfg = ensaioConfig();
if (!cfg) fail("Ensaio desligado: precisa de F44_ENSAIO=1, ambiente diferente de production, F44_ENSAIO_CLIENT_ID (uuid) e F44_ENSAIO_SECRET (24+ caracteres).");

const envFile = "/tmp/naya-ensaio/.env";
if (!fs.existsSync(envFile)) fail(`Falta ${envFile} (chave global da Evolution).`);
const adminKey = fs.readFileSync(envFile, "utf8").split("\n").find((l) => l.startsWith("AUTHENTICATION_API_KEY="))?.slice("AUTHENTICATION_API_KEY=".length).trim();
if (!adminKey) fail("Falta AUTHENTICATION_API_KEY em /tmp/naya-ensaio/.env.");

const baseUrl = process.env.F44_GATEWAY_URL ?? "http://127.0.0.1:8080";
const token = randomBytes(24).toString("hex");
const prep = buildEnsaioChannel({ clientId: cfg.clientId, baseUrl, instance, token }, cfg);
if (!prep.ok) fail(prep.error);

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: client } = await db.from("clients").select("id, name").eq("id", cfg.clientId).maybeSingle();
if (!client) fail("Empresa de teste não encontrada.");
const { data: already } = await db.from("gateway_instances").select("id").eq("driver", "evolution").eq("instance_name", instance).maybeSingle();
if (already) fail(`A instância ${instance} já está registrada.`);

const made = await createInstance({ baseUrl, adminKey, instance, token });
if (!made.ok) fail(`Evolution: ${made.error}`);
console.log(`Instância ${instance} criada na Evolution.`);

const channel = { ...prep.channel, status: "desconectado" };
const ch = await db.from("channels").insert(channel).select("id").single();
if (ch.error || !ch.data) fail("Não foi possível gravar o canal (a instância já existe na Evolution; apague-a ou registre à mão).");
const channelId = ch.data.id;
const sec = await db.from("secrets").upsert(
  { client_id: cfg.clientId, owner_kind: "channel", owner_id: channelId, name: "bot_token", value_enc: encrypt(prep.credentialJson), updated_at: new Date().toISOString() },
  { onConflict: "client_id,owner_kind,owner_id,name" },
);
if (sec.error) fail("Não foi possível gravar a credencial.");
const gi = await db.from("gateway_instances").insert({ client_id: cfg.clientId, channel_id: channelId, driver: "evolution", instance_name: instance, status: "desconectado" }).select("id").single();
if (gi.error || !gi.data) fail("Não foi possível gravar gateway_instances.");
console.log(`Empresa: ${client.name}\nchannelId: ${channelId}\ngateway_instance: ${gi.data.id}\nRota do QR: /api/gateway/${channelId}/qr`);
