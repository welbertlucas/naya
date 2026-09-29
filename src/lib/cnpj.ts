// CNPJ: só números, com conferência dos dois dígitos verificadores.
export function cleanCnpj(input: string | null | undefined) {
  const d = (input ?? "").replace(/\D/g, "");
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return null;
  const calc = (base: string) => {
    const weights = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = [...base].reduce((s, n, i) => s + Number(n) * weights[i], 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const first = calc(d.slice(0, 12));
  const second = calc(d.slice(0, 12) + first);
  return d.endsWith(`${first}${second}`) ? d : null;
}

export const formatCnpj = (d: string | null | undefined) =>
  d && d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : d ?? "";

// CPF: só números, com conferência dos dois dígitos verificadores.
export function cleanCpf(input: string | null | undefined) {
  const d = (input ?? "").replace(/\D/g, "");
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return null;
  const calc = (base: string) => {
    const sum = [...base].reduce((s, n, i) => s + Number(n) * (base.length + 1 - i), 0);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const first = calc(d.slice(0, 9));
  const second = calc(d.slice(0, 9) + first);
  return d.endsWith(`${first}${second}`) ? d : null;
}
export const formatCpf = (d: string | null | undefined) => (d && d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : d ?? "");

export const cleanCep = (input: string | null | undefined) => {
  const d = (input ?? "").replace(/\D/g, "");
  return d.length === 8 ? d : null;
};
export const formatCep = (d: string | null | undefined) => (d && d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : d ?? "");

// Telefone da empresa (fixo ou celular) para mostrar: (11) 3456-7890 ou (11) 98765-4321.
export function formatPhone(input: string | null | undefined) {
  let d = (input ?? "").replace(/\D/g, "");
  if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return input ?? "";
}

export const TIMEZONES: [string, string][] = [
  ["America/Sao_Paulo", "Brasília (UTC−3): a maior parte do país"],
  ["America/Manaus", "Amazonas (UTC−4): AM, RO, RR, MT e MS"],
  ["America/Rio_Branco", "Acre (UTC−5): AC e sudoeste do AM"],
  ["America/Noronha", "Fernando de Noronha (UTC−2)"],
];
