// Previsão do tempo: tipos e rótulos usados no servidor e na tela.
export type Day = { date: string; code: number; max: number; min: number; rain: number };
export type Weather = { city: string; temp: number; code: number; days: Day[]; tips: string[] };

// Códigos WMO → ícone e descrição.
export function describe(code: number): { icon: string; label: string } {
  if (code === 0) return { icon: "☀️", label: "Céu limpo" };
  if (code <= 2) return { icon: "🌤️", label: "Poucas nuvens" };
  if (code === 3) return { icon: "☁️", label: "Nublado" };
  if (code <= 48) return { icon: "🌫️", label: "Neblina" };
  if (code <= 57) return { icon: "🌦️", label: "Garoa" };
  if (code <= 67) return { icon: "🌧️", label: "Chuva" };
  if (code <= 77) return { icon: "🌨️", label: "Neve" };
  if (code <= 82) return { icon: "🌧️", label: "Pancadas de chuva" };
  return { icon: "⛈️", label: "Tempestade" };
}

export const WEEKDAY = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
export const dow = (d: string) => new Date(`${d}T12:00:00-03:00`).getDay();
export const dayName = (d: string, today: string) => (d === today ? "Hoje" : WEEKDAY[dow(d)].replace(/^./, (c) => c.toUpperCase()));

