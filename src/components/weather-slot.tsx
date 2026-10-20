import Link from "next/link";
import { WeatherChip, WeatherIcon } from "@/components/weather-chip";
import { getWeather } from "@/lib/weather";

// Previsão da cidade da empresa (Open-Meteo, grátis). Sem cidade, mostra onde configurar.
// `compact`: a versão da barra escura do celular (ver WeatherChip), com o link "definir cidade" também em tom escuro.
export async function WeatherSlot({ slug, city, segment, enabled, compact = false, top = false }: { slug: string; city: string | null; segment: string; enabled: boolean; compact?: boolean; top?: boolean }) {
  if (!enabled) return null;
  const w = city ? await getWeather(city, segment) : null;
  if (!w) {
    const hint = city ? `Não encontrei a previsão para “${city}”` : "Informe a cidade para ver a previsão do tempo";
    return (
      <Link href={`/c/${slug}/configuracoes`} title={hint} aria-label={compact ? hint : undefined}
        className={compact || top
          ? "grid shrink-0 place-items-center rounded-xl border border-side-line bg-side-hover px-2.5 text-side-muted hover:bg-side-active"
          : "flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-muted hover:bg-ground"}>
        <WeatherIcon kind="poucas-nuvens" /><span className="hidden xl:inline">{city ? "Previsão indisponível" : "Definir cidade"}</span>
      </Link>
    );
  }
  return <WeatherChip w={w} today={new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" })} compact={compact || top} top={top} />;
}
