// Telefones brasileiros num formato só (55 + DDD + número), para o mesmo cliente não virar dois contatos.
// O WhatsApp às vezes manda celulares antigos sem o nono dígito: 55 11 8765-4321 e 55 11 98765-4321 são a mesma pessoa.

export function normalizeBrPhone(input: string | null | undefined): string | null {
  let d = (input ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (!d.startsWith("55") || (d.length !== 12 && d.length !== 13)) return null;
  const ddd = Number(d.slice(2, 4));
  if (ddd < 11 || ddd > 99 || d[2] === "0" || d[3] === "0") return null;
  const local = d.slice(4);
  // Celular sem o 9 (começa com 6 a 9 e tem 8 dígitos): acrescenta o 9.
  if (local.length === 8 && /^[6-9]/.test(local)) return `55${d.slice(2, 4)}9${local}`;
  // Com 9 dígitos, só celular (começa com 9).
  if (local.length === 9 && local[0] !== "9") return null;
  return d;
}

export const isMobile = (e164: string) => e164.length === 13;

// Para mostrar: 5561992121026 vira (61) 99212-1026. Se não for um número no formato padrão, devolve como veio.
export function formatBrPhone(e164: string | null | undefined): string {
  const d = (e164 ?? "").replace(/\D/g, "");
  if (d.length === 13 && d.startsWith("55")) return `(${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}`;
  if (d.length === 12 && d.startsWith("55")) return `(${d.slice(2, 4)}) ${d.slice(4, 8)}-${d.slice(8)}`;
  return e164 ?? "";
}
