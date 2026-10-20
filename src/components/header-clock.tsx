"use client";

import { useEffect, useMemo, useState } from "react";
import { formatClock, resolveTimezone, startMinuteTicker, type ClockParts } from "@/lib/header-clock";

// Hora e data da empresa no cabeçalho: a data pequena sobre a hora, em texto, sem moldura.
// Servidor e navegador desenham o MESMO espaço reservado no primeiro render (a hora só entra depois de montar), então não há diferença
// de hidratação. A hora vem do relógio do aparelho, convertida para o fuso da empresa: nenhuma consulta ao banco nem serviço externo.
// `light`: barra clara do computador. `dark`: barra escura do celular e do tablet, onde o espaço é medido (menu 40px, logo ~121px, sino 36px e
// perfil 46px já ocupam quase tudo): a hora entra a partir de 360px, a data curta a partir de 400px, e abaixo de 360px o relógio fica oculto.
export function HeaderClock({ timezone, variant }: { timezone: string | null | undefined; variant: "light" | "dark" }) {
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

  return <HeaderClockView now={now} tz={tz} variant={variant} />;
}

// Só o desenho (sem estado nem efeitos): `now` nulo é o espaço reservado do primeiro render; preenchido é o relógio pronto.
export function HeaderClockView({ now, tz, variant }: { now: ClockParts | null; tz: string; variant: "light" | "dark" }) {
  const dark = variant === "dark";
  // Escuro: some abaixo de 360px (sem espaço) e não usa folga lateral. Claro: sempre visível.
  const base = `shrink-0 flex-col items-end justify-center leading-tight ${dark ? "hidden min-[360px]:flex" : "flex px-1"}`;

  if (!now) {
    // Espaço reservado (mesma largura mínima e altura do relógio pronto) para a barra não pular quando a hora aparecer.
    return <div aria-hidden data-header-clock="loading" data-variant={variant} data-timezone={tz} className={`${base} ${dark ? "min-w-[2.6rem] min-[400px]:min-w-[4.6rem]" : "min-w-[6.5rem] xl:min-w-[9.5rem]"} h-[34px]`} />;
  }
  return (
    <time dateTime={now.iso} aria-label={`${now.long}, ${now.time}`} data-header-clock="ready" data-variant={variant} data-timezone={tz} className={base}>
      {dark ? (
        <>
          <span aria-hidden className="hidden whitespace-nowrap text-[10.5px] text-side-muted min-[400px]:block">{now.short}</span>
          <span aria-hidden className="text-[15px] font-semibold tabular-nums text-side-ink">{now.time}</span>
        </>
      ) : (
        <>
          <span aria-hidden className="whitespace-nowrap text-[11px] text-accent">
            <span className="hidden xl:inline">{now.long}</span>
            <span className="xl:hidden">{now.short}</span>
          </span>
          <span aria-hidden className="text-[17px] font-semibold tabular-nums text-ink">{now.time}</span>
        </>
      )}
    </time>
  );
}
