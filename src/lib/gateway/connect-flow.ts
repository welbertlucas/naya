// Fluxo "Conectar WhatsApp" no navegador (F44): provisiona pela action, pede o QR UMA vez, acompanha só o status e deixa o usuário pedir QR novo.
// Sem React e sem acesso direto ao navegador (fetch, relógio e visibilidade entram por parâmetro), para ser testado com relógio falso.
// O QR é uma senha de login: vive só no estado desta função e no que o componente desenha; nunca em storage, log (nenhum console aqui) nem analytics.
// /qr é chamado na abertura e quando o usuário pede; o polling usa SÓ /status. O servidor continua decidindo tudo (sessão, empresa, permissão).
import type { ConnectResult } from "@/lib/gateway/connect";

export const STATUS_INTERVAL_MS = 5000;
export const STATUS_MAX_INTERVAL_MS = 30000;
export const STALE_AFTER_IDLE_POLLS = 3; // desconectado 3 vezes seguidas com QR na tela: o código provavelmente venceu

export const MSG_QR_RENEW = "Não foi possível gerar um novo código agora. Aguarde alguns minutos e tente novamente.";
export const MSG_QR_FIRST = "Não foi possível obter o código agora. Tente de novo em instantes.";

export type FlowView =
  | { kind: "provisionando" }
  | { kind: "preparando" }
  | { kind: "qr"; qr: string; count: number | null; stale: boolean; notice: string | null; busy: boolean }
  | { kind: "conectado" }
  | { kind: "erro"; message: string };

export type FlowDeps = {
  connect: () => Promise<ConnectResult>;
  fetch: typeof fetch;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
  isVisible: () => boolean;
  onVisibilityChange: (cb: () => void) => () => void; // devolve a função que remove o listener
  onChange: (view: FlowView) => void;
  onConnected: () => void; // a tela atualiza o card
};

type Json = { status?: unknown; qr?: unknown; count?: unknown; error?: unknown };

export function createConnectFlow(d: FlowDeps) {
  let view: FlowView = { kind: "provisionando" };
  let closed = false, channelId: string | null = null;
  let timer: unknown = null, polling = false, qrBusy = false, failures = 0, idle = 0;
  let removeListener: (() => void) | null = null;
  const abort = new AbortController();

  const set = (v: FlowView) => { if (closed) return; view = v; d.onChange(v); };
  const clearTimer = () => { if (timer !== null) { d.clearTimeout(timer); timer = null; } };
  const get = async (path: "qr" | "status") => {
    const res = await d.fetch(`/api/gateway/${channelId}/${path}`, { cache: "no-store", credentials: "same-origin", signal: abort.signal });
    return { ok: res.ok, status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  };
  const connected = () => { clearTimer(); set({ kind: "conectado" }); d.onConnected(); };

  // Um timer só: toda agenda limpa a anterior. Só agenda com QR na tela e aba visível.
  const schedule = () => {
    clearTimer();
    if (closed || view.kind !== "qr" || !d.isVisible()) return;
    const delay = failures ? Math.min(STATUS_INTERVAL_MS * 2 ** failures, STATUS_MAX_INTERVAL_MS) : STATUS_INTERVAL_MS;
    timer = d.setTimeout(() => { timer = null; void poll(); }, delay);
  };

  async function poll() {
    if (closed || polling || view.kind !== "qr" || !d.isVisible()) return;
    polling = true;
    try {
      const r = await get("status");
      if (closed) return;
      if (r.ok && r.body.status === "conectado") return connected();
      if (r.ok) {
        failures = 0;
        idle = r.body.status === "desconectado" ? idle + 1 : 0;
        if (view.kind === "qr" && !view.stale && idle >= STALE_AFTER_IDLE_POLLS) set({ ...view, stale: true });
      } else failures++;
    } catch { if (closed) return; failures++; } finally { polling = false; }
    schedule();
  }

  // Pede o QR ao servidor (abertura e pedido explícito do usuário). Nunca roda em loop.
  async function requestQr(explicit: boolean) {
    if (closed || qrBusy || !channelId) return;
    qrBusy = true;
    const before = view.kind === "qr" ? view : null;
    if (before) set({ ...before, busy: true, notice: null });
    try {
      const r = await get("qr");
      if (closed) return;
      if (r.ok && r.body.status === "conectado") return connected();
      if (r.ok && r.body.status === "aguardando_qr" && typeof r.body.qr === "string" && r.body.qr) {
        const count = typeof r.body.count === "number" ? r.body.count : null;
        const same = before && before.qr === r.body.qr && before.count === count;
        idle = 0; failures = 0;
        set({ kind: "qr", qr: r.body.qr, count, stale: false, notice: null, busy: false });
        if (!same || !timer) schedule();
        return;
      }
      const safe = r.status === 401 || r.status === 403 || r.status === 404; // mensagens fixas do servidor, sem detalhe do gateway
      const text = safe && typeof r.body.error === "string" ? r.body.error : explicit ? MSG_QR_RENEW : MSG_QR_FIRST;
      set(before ? { ...before, busy: false, notice: text } : { kind: "erro", message: text });
    } catch {
      if (closed) return;
      set(before ? { ...before, busy: false, notice: MSG_QR_RENEW } : { kind: "erro", message: MSG_QR_FIRST });
    } finally { qrBusy = false; }
    if (view.kind === "qr") schedule();
  }

  return {
    get view() { return view; },
    // Abre: provisiona pela action (idempotente) e depois pede o QR.
    async start() {
      set({ kind: "provisionando" });
      let r: ConnectResult;
      try { r = await d.connect(); } catch { return set({ kind: "erro", message: "Não foi possível preparar a conexão do WhatsApp. Tente de novo." }); }
      if (closed) return;
      if (!r.ok) return set({ kind: "erro", message: r.message });
      channelId = r.channelId;
      set({ kind: "preparando" });
      if (!removeListener) {
        removeListener = d.onVisibilityChange(() => {
          if (!d.isVisible()) return clearTimer();   // aba oculta: pausa
          if (view.kind === "qr" && timer === null) void poll(); // voltou: confere já e retoma
        });
      }
      await requestQr(false);
    },
    renew: () => requestQr(true),
    // "Tentar de novo" depois de um erro
    retry() { return channelId ? requestQr(false) : this.start(); },
    close() {
      closed = true; clearTimer(); abort.abort();
      removeListener?.(); removeListener = null;
    },
  };
}
