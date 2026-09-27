import Link from "next/link";
import { WeatherChip } from "@/components/weather-chip";
import { getWeather } from "@/lib/weather";

// Previsão da cidade da empresa (Open-Meteo, grátis). Sem cidade, mostra onde configurar.
export async function WeatherSlot({ slug, city, segment, enabled, dark }: { slug: string; city: string | null; segment: string; enabled: boolean; dark?: boolean }) {
  if (!enabled) return null;
  const w = city ? await getWeather(city, segment) : null;
  if (!w) {
    return (
      <Link href={`/c/${slug}/configuracoes`} title={city ? `Não encontrei a previsão para “${city}”` : "Informe a cidade para ver a previsão do tempo"}
        className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm ${dark ? "border border-[#33423b] text-white" : "border border-line bg-surface text-muted hover:bg-ground"}`}>
        <span aria-hidden>🌤️</span><span className="hidden xl:inline">{city ? "Previsão indisponível" : "Definir cidade"}</span>
      </Link>
    );
  }
  return <WeatherChip w={w} dark={dark} today={new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" })} />;
}
