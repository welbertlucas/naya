// Fluxo "Desconectar WhatsApp" no navegador (F44): chama a action e, enquanto o gateway ainda não confirmou, olha SÓ o /status (nunca o /qr) até sair de "conectado".
// Sem React e sem acesso direto ao navegador (fetch e relógio entram por parâmetro), para ser testado com relógio falso. Nenhum console, nenhum storage.
import type { DisconnectResult } from "@/lib/gateway/disconnect";

export const DISCONNECT_POLL_MS = 2000;
export const DISCONNECT_POLL_MAX = 8; // ~16 s

export type DisconnectView = { kind: "ocioso" } | { kind: "confirmar" } | { kind: "desconectando" } | { kind: "pronto" } | { kind: "erro"; message: string };
export const MSG_SLOW = "A desconexão está demorando. Atualize a página em instantes para ver o estado.";

export type DisconnectDeps = {
  disconnect: () => Promise<DisconnectResult>;
  fetch: typeof fetch;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
  onChange: (v: DisconnectView) => void;
  onDone: () => void; // a tela atualiza o card
};

export function createDisconnectFlow(channelId: string, d: DisconnectDeps) {
  let view: DisconnectView = { kind: "ocioso" };
  let closed = false, timer: unknown = null, tries = 0, running = false;
  const set = (v: DisconnectView) => { if (closed) return; view = v; d.onChange(v); };
  const finish = () => { set({ kind: "pronto" }); d.onDone(); };

  async function poll() {
    timer = null;
    if (closed) return;
    let status: unknown = "conectado";
    try {
      const res = await d.fetch(`/api/gateway/${channelId}/status`, { cache: "no-store", credentials: "same-origin" });
      if (res.ok) status = ((await res.json().catch(() => ({}))) as { status?: unknown }).status;
    } catch { /* falha passageira: tenta de novo */ }
    if (closed) return;
    if (status !== "conectado") return finish();
    if (++tries >= DISCONNECT_POLL_MAX) { set({ kind: "erro", message: MSG_SLOW }); d.onDone(); return; }
    timer = d.setTimeout(() => void poll(), DISCONNECT_POLL_MS);
  }

  return {
    get view() { return view; },
    ask() { if (view.kind === "ocioso" || view.kind === "erro") set({ kind: "confirmar" }); },
    cancel() { if (view.kind === "confirmar") set({ kind: "ocioso" }); },
    async confirm() {
      if (running || view.kind !== "confirmar") return;
      running = true; tries = 0;
      set({ kind: "desconectando" });
      try {
        const r = await d.disconnect();
        if (closed) return;
        if (!r.ok) return set({ kind: "erro", message: r.message });
        if (r.confirmed && r.status !== "conectado") return finish();
        timer = d.setTimeout(() => void poll(), DISCONNECT_POLL_MS);
      } catch { if (!closed) set({ kind: "erro", message: "Não foi possível desconectar o WhatsApp. Tente de novo." }); }
      finally { running = false; }
    },
    close() { closed = true; if (timer !== null) { d.clearTimeout(timer); timer = null; } },
  };
}
