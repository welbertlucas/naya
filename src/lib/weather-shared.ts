// Previsão do tempo: tipos e rótulos usados no servidor e na tela.
export type Day = { date: string; code: number; max: number; min: number; rain: number };
export type Weather = { city: string; temp: number; code: number; days: Day[]; tips: string[] };

export type WeatherKind = "sol" | "poucas-nuvens" | "nublado" | "neblina" | "garoa" | "chuva" | "neve" | "tempestade";

// Códigos WMO → tipo (pro ícone colorido animado) e descrição.
export function describe(code: number): { kind: WeatherKind; label: string } {
  if (code === 0) return { kind: "sol", label: "Céu limpo" };
  if (code <= 2) return { kind: "poucas-nuvens", label: "Poucas nuvens" };
  if (code === 3) return { kind: "nublado", label: "Nublado" };
  if (code <= 48) return { kind: "neblina", label: "Neblina" };
  if (code <= 57) return { kind: "garoa", label: "Garoa" };
  if (code <= 67) return { kind: "chuva", label: "Chuva" };
  if (code <= 77) return { kind: "neve", label: "Neve" };
  if (code <= 82) return { kind: "chuva", label: "Pancadas de chuva" };
  return { kind: "tempestade", label: "Tempestade" };
}

export const WEEKDAY = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
export const dow = (d: string) => new Date(`${d}T12:00:00-03:00`).getDay();
export const dayName = (d: string, today: string) => (d === today ? "Hoje" : WEEKDAY[dow(d)].replace(/^./, (c) => c.toUpperCase()));

