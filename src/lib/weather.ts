import "server-only";

// Previsão do tempo (Open-Meteo: gratuito, sem chave) para a cidade do cliente, com dicas práticas.

import { type Day, dow, type Weather, WEEKDAY } from "@/lib/weather-shared";

// Dicas simples a partir da semana, para academias e estúdios (a Naya é só para academias desde 03/12/2026).
function tips(days: Day[]): string[] {
  const out: string[] = [];
  const weekend = days.filter((d) => [0, 6].includes(dow(d.date)));
  const sunnyWeekend = weekend.length && weekend.every((d) => d.rain < 30 && d.code <= 3);
  const hot = days.filter((d) => d.max >= 30).length;
  const rainy = days.filter((d) => d.rain >= 60);
  const cold = days.filter((d) => d.min <= 12).length;

  if (sunnyWeekend) out.push("Fim de semana de sol: divulgue aulas ao ar livre ou um desafio de fim de semana.");
  if (rainy.length >= 2) {
    out.push(`Chuva em ${rainy.length} dias (${rainy.slice(0, 3).map((d) => WEEKDAY[dow(d.date)]).join(", ")}): as faltas costumam subir; reforce a confirmação dos horários na véspera.`);
  }
  if (hot >= 3) out.push("Semana quente: lembre os alunos de se hidratar e divulgue horários de manhã cedo e à noite.");
  if (cold >= 2) out.push("Frio chegando: agenda tende a esvaziar cedo; ofereça horários mais no meio do dia.");
  if (!out.length) out.push("Semana de tempo estável: siga o planejamento normal de conteúdo e campanhas.");
  return out.slice(0, 3);
}

async function place(city: string) {
  const name = city.split(/[,-]/)[0].trim();
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: "5", language: "pt", countryCode: "BR" })}`, { next: { revalidate: 86400 } });
  const j = (await res.json()) as { results?: { latitude: number; longitude: number; name: string; admin1?: string }[] };
  const uf = city.match(/\b([A-Z]{2})\b\s*$/)?.[1];
  return j.results?.find((r) => !uf || (r.admin1 ?? "").toUpperCase().includes(uf)) ?? j.results?.[0] ?? null;
}

export async function getWeather(city: string | null | undefined): Promise<Weather | null> {
  if (!city?.trim()) return null;
  try {
    const p = await place(city);
    if (!p) return null;
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${new URLSearchParams({
      latitude: String(p.latitude), longitude: String(p.longitude), current: "temperature_2m,weather_code",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max", timezone: "America/Sao_Paulo", forecast_days: "7",
    })}`, { next: { revalidate: 1800 }, signal: AbortSignal.timeout(4000) });
    const j = await res.json();
    const days: Day[] = (j.daily?.time ?? []).map((date: string, i: number) => ({
      date, code: j.daily.weather_code[i], max: Math.round(j.daily.temperature_2m_max[i]), min: Math.round(j.daily.temperature_2m_min[i]), rain: j.daily.precipitation_probability_max[i] ?? 0,
    }));
    return { city: p.name, temp: Math.round(j.current?.temperature_2m ?? days[0]?.max ?? 0), code: j.current?.weather_code ?? days[0]?.code ?? 0, days, tips: tips(days) };
  } catch {
    return null;
  }
}
