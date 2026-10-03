// Modo teste: com TEST_MODE_EMAIL definido, nada sai da Naya para ninguém além do dono do teste. Os contatos continuam
// fictícios (geram dados e histórico), mas todo envio proativo — e-mail, Telegram, WhatsApp — é desviado para o destino
// de teste do canal. Canal sem destino de teste configurado é BLOQUEADO (nunca cai no endereço original).
// Sem TEST_MODE_EMAIL o sistema se comporta como sempre. Funções puras: o que lê o ambiente é só `testModeFromEnv`.

export type TestMode = { email: string; telegram: string | null; whatsapp: string | null };

export function testModeFromEnv(env: Record<string, string | undefined> = process.env): TestMode | null {
  const email = env.TEST_MODE_EMAIL?.trim();
  if (!email) return null;
  return { email, telegram: env.TEST_MODE_TELEGRAM_CHAT?.trim() || null, whatsapp: env.TEST_MODE_WHATSAPP?.trim() || null };
}

export type Redirect = { ok: true; to: string; tag: string } | { ok: false; error: string };

const tagFor = (original: string, label?: string | null) => `[teste → ${label?.trim() || original}]`;

// Para onde vai um envio. `original` = endereço/id do contato; `label` = nome para o aviso. Modo teste desligado: null.
export function redirectFor(mode: TestMode | null, channel: string, original: string, label?: string | null): Redirect | null {
  if (!mode) return null;
  const to = channel === "email" ? mode.email : channel === "telegram" ? mode.telegram : channel === "whatsapp" ? mode.whatsapp : null;
  if (!to) return { ok: false, error: `Modo teste: sem destino de teste para ${channel}. Nada foi enviado.` };
  return { ok: true, to, tag: tagFor(original, label) };
}
