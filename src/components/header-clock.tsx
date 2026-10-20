"use client";

import { useEffect, useMemo, useState } from "react";
import { formatClock, resolveTimezone, startMinuteTicker, type ClockParts } from "@/lib/header-clock";

// Hora e data da empresa na barra do computador: a data pequena sobre a hora, em texto, sem moldura.
// Servidor e navegador desenham o MESMO espaço reservado no primeiro render (a hora só entra depois de montar), então não há diferença
// de hidratação. A hora vem do relógio do aparelho, convertida para o fuso da empresa: nenhuma consulta ao banco nem serviço externo.
// Só existe na barra clara do computador. A barra escura do celular e do tablet não tem relógio (lá mora a previsão do tempo).
export function HeaderClock({ timezone }: { timezone: string | null | undefined }) {
  const tz = useMemo(() => resolveTimezone(timezone), [timezone]);
  const [now, setNow] = useState<ClockParts | null>(null);

  useEffect(() => {
    const update = () => setNow(formatClock(Date.now(), tz));
    update();
    const stop = startMinuteTicker(Date.now, update);
    // Aba em segundo plano pode atrasar o aviso do minuto: ao voltar, atualiza na hora.
    const onVisible = () => { if (!document.hidden) update(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { stop(); document.removeEventListener("visibilitychange", onVisible); };
  }, [tz]);

  return <HeaderClockView now={now} tz={tz} />;
}

// Só o desenho (sem estado nem efeitos): `now` nulo é o espaço reservado do primeiro render; preenchido é o relógio pronto.
export function HeaderClockView({ now, tz }: { now: ClockParts | null; tz: string }) {
  const base = "flex shrink-0 flex-col items-end justify-center px-1 leading-tight";

  if (!now) {
    // Espaço reservado (mesma largura mínima e altura do relógio pronto) para a barra não pular quando a hora aparecer.
    return <div aria-hidden data-header-clock="loading" data-timezone={tz} className={`${base} h-[34px] min-w-[6.5rem] xl:min-w-[9.5rem]`} />;
  }
  return (
    <time dateTime={now.iso} aria-label={`${now.long}, ${now.time}`} data-header-clock="ready" data-timezone={tz} className={base}>
      <span aria-hidden className="whitespace-nowrap text-[11px] text-accent">
        <span className="hidden xl:inline">{now.long}</span>
        <span className="xl:hidden">{now.short}</span>
      </span>
      <span aria-hidden className="text-[17px] font-semibold tabular-nums text-ink">{now.time}</span>
    </time>
  );
}
