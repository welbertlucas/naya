"use client";

import { useEffect, useRef } from "react";

// Marcador invisível no fim de uma lista: rola para ele assim que a conversa abre, para não precisar
// arrastar até o final manualmente (principalmente em conversas grandes). "key" força rolar de novo ao trocar de conversa.
export function ScrollToBottom({ scrollKey }: { scrollKey: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: "end" }); }, [scrollKey]);
  return <div ref={ref} aria-hidden />;
}
