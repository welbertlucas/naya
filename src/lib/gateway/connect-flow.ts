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
export const MSG_CODE = "Não foi possível gerar o código agora. Tente de novo em instantes.";

export type FlowView =
  | { kind: "provisionando" }
  | { kind: "preparando" }
  | { kind: "qr"; qr: string; count: number | null; stale: boolean; notice: string | null; busy: boolean }
  // Conectar com número de telefone (sem QR): "numero" pede o número; "codigo" mostra o código de 8 letras, que o gateway troca de tempos em tempos.
  | { kind: "numero"; notice: string | null; busy: boolean }
  | { kind: "codigo"; code: string; stale: boolean; notice: string | null; busy: boolean }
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

type Json = { status?: unknown; qr?: unknown; count?: unknown; error?: unknown; code?: unknown };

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
  // Código de pareamento: POST com { phone } começa; sem corpo, só lê o código atual.
  const pair = async (phone?: string) => {
    const res = await d.fetch(`/api/gateway/${channelId}/codigo`, { method: "POST", cache: "no-store", credentials: "same-origin", signal: abort.signal, headers: { "content-type": "application/json" }, body: JSON.stringify(phone === undefined ? {} : { phone }) });
    return { ok: res.ok, status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  };
  const watching = () => view.kind === "qr" || view.kind === "codigo";
  const connected = () => { clearTimer(); set({ kind: "conectado" }); d.onConnected(); };

  // Um timer só: toda agenda limpa a anterior. Só agenda com QR na tela e aba visível.
  const schedule = () => {
    clearTimer();
    if (closed || !watching() || !d.isVisible()) return;
    const delay = failures ? Math.min(STATUS_INTERVAL_MS * 2 ** failures, STATUS_MAX_INTERVAL_MS) : STATUS_INTERVAL_MS;
    timer = d.setTimeout(() => { timer = null; void poll(); }, delay);
  };

  async function poll() {
    if (closed || polling || !watching() || !d.isVisible()) return;
    polling = true;
    try {
      if (view.kind === "codigo") {
        // No modo código, a mesma consulta traz o estado e o código atual (o gateway troca o código a cada renovação).
        const r = await pair();
        if (closed) return;
        if (r.ok && r.body.status === "conectado") return connected();
        if (r.ok && r.body.status === "aguardando_codigo" && typeof r.body.code === "string") {
          failures = 0; idle = 0;
          if (view.kind === "codigo") set({ ...view, code: r.body.code, stale: false });
        } else if (r.ok) {
          failures = 0; idle++;
          if (view.kind === "codigo" && !view.stale && idle >= STALE_AFTER_IDLE_POLLS) set({ ...view, stale: true });
        } else failures++;
      } else {
        const r = await get("status");
        if (closed) return;
        if (r.ok && r.body.status === "conectado") return connected();
        if (r.ok) {
          failures = 0;
          idle = r.body.status === "desconectado" ? idle + 1 : 0;
          if (view.kind === "qr" && !view.stale && idle >= STALE_AFTER_IDLE_POLLS) set({ ...view, stale: true });
        } else failures++;
      }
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
          if (watching() && timer === null) void poll(); // voltou: confere já e retoma
        });
      }
      await requestQr(false);
    },
    renew: () => requestQr(true),
    // "Conectar com número de telefone": para o QR e pede o número (nada é enviado ao gateway até a pessoa pedir o código).
    askPhone() { if (closed || !channelId) return; clearTimer(); set({ kind: "numero", notice: null, busy: false }); },
    backToQr() { if (closed || !channelId) return; clearTimer(); set({ kind: "preparando" }); return requestQr(true); },
    async requestCode(phone: string) {
      if (closed || !channelId || qrBusy) return;
      qrBusy = true;
      const before = view.kind === "numero" || view.kind === "codigo" ? view : null;
      clearTimer();
      if (before) set({ ...before, busy: true, notice: null });
      try {
        const r = await pair(phone);
        if (closed) return;
        if (r.ok && r.body.status === "conectado") return connected();
        if (r.ok && r.body.status === "aguardando_codigo" && typeof r.body.code === "string" && r.body.code) {
          idle = 0; failures = 0;
          set({ kind: "codigo", code: r.body.code, stale: false, notice: null, busy: false });
          schedule();
          return;
        }
        const text = (r.status === 400 || r.status === 429 || r.status === 401 || r.status === 403 || r.status === 404) && typeof r.body.error === "string" ? r.body.error : MSG_CODE;
        set(before ? { ...before, busy: false, notice: text } : { kind: "numero", notice: text, busy: false });
      } catch {
        if (closed) return;
        set(before ? { ...before, busy: false, notice: MSG_CODE } : { kind: "numero", notice: MSG_CODE, busy: false });
      } finally { qrBusy = false; }
    },
    // "Tentar de novo" depois de um erro
    retry() { return channelId ? requestQr(false) : this.start(); },
    close() {
      closed = true; clearTimer(); abort.abort();
      removeListener?.(); removeListener = null;
    },
  };
}
