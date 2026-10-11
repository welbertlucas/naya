// Modo teste: nada sai da Naya para ninguém além do dono do teste. Os contatos continuam fictícios (geram dados e
// histórico), mas todo envio proativo — e-mail e WhatsApp — é desviado para o destino de teste do canal.
// Canal sem destino de teste configurado é BLOQUEADO (nunca cai no endereço original).
// Fora de produção (VERCEL_ENV diferente de "production", inclusive ausente) o modo é SEMPRE ligado, sem depender de
// variável. Em produção liga se qualquer TEST_MODE_* existir, e cada variável protege só o seu canal; remover as três (F15)
// desliga. Funções puras: o que lê o ambiente é só `testModeFromEnv`.

export type TestMode = { email: string | null; whatsapp: string | null };

let logged = false;
export function resetTestModeLog() { logged = false; }

// Uma linha por inicialização do processo, sem dados: só ligado/desligado e o ambiente (nunca valores nem destinos).
function logOnce(on: boolean, production: boolean) {
  if (logged) return;
  logged = true;
  console.info(`modo teste: ${on ? "ligado" : "desligado"} (ambiente: ${production ? "production" : "outro"})`);
}

export function testModeFromEnv(env: Record<string, string | undefined> = process.env): TestMode | null {
  const production = env.VERCEL_ENV === "production";
  const mode: TestMode = {
    email: env.TEST_MODE_EMAIL?.trim() || null,
    whatsapp: env.TEST_MODE_WHATSAPP?.trim() || null,
  };
  const on = !production || !!(mode.email || mode.whatsapp);
  if (env === process.env) logOnce(on, production);
  return on ? mode : null;
}

export type Redirect = { ok: true; to: string; tag: string } | { ok: false; error: string };

const tagFor = (original: string, label?: string | null) => `[teste → ${label?.trim() || original}]`;

// Para onde vai um envio. `original` = endereço/id do contato; `label` = nome para o aviso. Modo teste desligado: null.
export function redirectFor(mode: TestMode | null, channel: string, original: string, label?: string | null): Redirect | null {
  if (!mode) return null;
  // "whatsapp_gateway" (conexão pelo celular) usa o mesmo destino de teste do WhatsApp.
  const family = channel.startsWith("whatsapp") ? "whatsapp" : channel;
  const to = family === "email" ? mode.email : family === "whatsapp" ? mode.whatsapp : null;
  if (!to) return { ok: false, error: `Modo teste: sem destino de teste para ${channel}. Nada foi enviado.` };
  return { ok: true, to, tag: tagFor(original, label) };
}

// Exceção CONTROLADA do modo teste para os dois envios transacionais do F12 (Confirmação 24h e Lembrete 2h): TEST_MODE_DIRECT_CLIENT_IDS = UUIDs de empresas, separados por vírgula
// ou espaço, definido SÓ no ambiente (Vercel), nunca pelo banco nem pelo navegador. FECHADA por padrão: variável ausente, vazia ou com QUALQUER item que não seja um UUID
// (erro de digitação) não libera nenhuma empresa. Só vale para a empresa listada; as demais seguem integralmente o modo teste. Não desliga o modo teste nem toca nos outros canais.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function directClientIdsFromEnv(env: Record<string, string | undefined> = process.env): ReadonlySet<string> {
  const raw = (env.TEST_MODE_DIRECT_CLIENT_IDS ?? "").trim();
  if (!raw) return new Set();
  const items = raw.split(/[\s,;]+/).filter(Boolean);
  if (!items.every((x) => UUID.test(x))) return new Set(); // falha fechada: um item inválido invalida a lista inteira
  return new Set(items.map((x) => x.toLowerCase()));
}
export const isDirectTransactionalClient = (clientId: string, env: Record<string, string | undefined> = process.env) => UUID.test(clientId) && directClientIdsFromEnv(env).has(clientId.toLowerCase());

