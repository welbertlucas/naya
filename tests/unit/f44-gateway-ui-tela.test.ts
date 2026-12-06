// F44: card "WhatsApp API não oficial" e telas do modal, renderizados no servidor (sem navegador). Nada de rede nem de action real.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { GatewayChannelCard, connectedSince, pickGatewayCard } from "@/components/gateway-channel-card";
import { GatewayDisconnectView } from "@/components/gateway-disconnect-button";
import type { DisconnectView } from "@/lib/gateway/disconnect-flow";
import { GatewayConnectView, PAIRING_CODE_ENABLED, RISK_NOTICE, STEPS } from "@/components/gateway-connect-dialog";
import type { FlowView } from "@/lib/gateway/connect-flow";

const connect = vi.fn(async () => { throw new Error("a action real não deve rodar na renderização"); });
const disconnect = vi.fn(async () => { throw new Error("a action real não deve rodar na renderização"); });
const ch = (id: string, kind: string, status = "desconectado", settings: unknown = {}) => ({ id, kind, name: "Canal", status, settings });
const card = (channels: ReturnType<typeof ch>[], instances: { channel_id: string; status: string; connected_at?: string | null }[] = [], extra: { phone?: string | null; now?: number } = {}) =>
  renderToStaticMarkup(createElement(GatewayChannelCard, { slug: "empresa-a", card: pickGatewayCard(channels, instances), connect, disconnect, ...extra }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("card WhatsApp API não oficial", () => {
  it("sem canal: Desconectado (vermelho) e botão Conectar WhatsApp, sem Desconectar", () => {
    const html = card([]);
    expect(html).toContain("WhatsApp API não oficial"); expect(html).not.toContain("Gateway</span>"); expect(html).toContain("Conecte um WhatsApp usando um aparelho celular.");
    expect(text(html)).toContain("Desconectado"); expect(html).toContain("bg-bad"); expect(html).toContain("Conectar WhatsApp"); expect(html).not.toContain("Reconectar"); expect(html).not.toContain("Desconectar WhatsApp");
    expect(html).toContain(RISK_NOTICE);
  });
  it("canal desconectado (também depois de desconectar): Conectar WhatsApp, e o canal continua o mesmo", () => {
    const html = card([ch("a", "whatsapp_gateway")], [{ channel_id: "a", status: "desconectado" }]);
    expect(text(html)).toContain("Desconectado"); expect(html).toContain("Conectar WhatsApp"); expect(html).not.toContain("Desconectar WhatsApp");
  });
  it("aguardando conexão (amarelo): vem de gateway_instances, pede para escanear e oferece Mostrar QR Code", () => {
    const html = card([ch("a", "whatsapp_gateway", "desconectado")], [{ channel_id: "a", status: "aguardando_qr" }]);
    expect(text(html)).toContain("Aguardando conexão"); expect(html).toContain("bg-warn"); expect(text(html)).toContain("Escaneie o QR Code com o WhatsApp"); expect(html).toContain("Mostrar QR Code");
    expect(html).not.toContain("Desconectar WhatsApp");
  });
  it("conectado (verde): WhatsApp conectado, número, desde quando e Desconectar WhatsApp; sem botão de conectar", () => {
    const now = Date.parse("2026-10-08T12:00:00Z");
    const html = card([ch("a", "whatsapp_gateway", "conectado")], [{ channel_id: "a", status: "conectado", connected_at: "2026-10-08T01:24:44Z" }], { phone: "+55 11 91234-5678", now });
    const t = text(html);
    expect(t).toContain("WhatsApp conectado"); expect(html).toContain("bg-ok"); expect(t).toContain("Número: +55 11 91234-5678"); expect(t).toContain("Conectado desde 07/10 22:24");
    expect(html).toContain("Desconectar WhatsApp"); expect(html).not.toContain("Conectar WhatsApp"); expect(html).not.toContain("Reconectar"); expect(html).not.toContain("Escaneie");
  });
  it("conectado sem número (o gateway não informou): não mostra a linha do número nem inventa um", () => {
    const html = card([ch("a", "whatsapp_gateway", "conectado")], [{ channel_id: "a", status: "conectado", connected_at: new Date().toISOString() }], { phone: null });
    expect(text(html)).not.toContain("Número"); expect(text(html)).toContain("Conectado agora");
  });
  it("erro: Com erro e Reconectar", () => {
    const html = card([ch("a", "whatsapp_gateway", "erro")], [{ channel_id: "a", status: "erro" }]);
    expect(text(html)).toContain("Com erro"); expect(html).toContain("Reconectar");
  });
  it("connectedSince: agora, desde data e hora de Brasília, e valor inválido some", () => {
    const now = Date.parse("2026-10-08T12:00:00Z");
    expect(connectedSince("2026-10-08T11:59:00Z", now)).toBe("Conectado agora");
    expect(connectedSince("2026-10-08T01:24:44Z", now)).toBe("Conectado desde 07/10 22:24");
    expect(connectedSince(null, now)).toBeNull(); expect(connectedSince("lixo", now)).toBeNull();
  });
  it("sem linha em gateway_instances cai no espelho do canal; estado desconhecido vira desconectado", () => {
    expect(pickGatewayCard([ch("a", "whatsapp_gateway", "conectado")], [])).toEqual({ id: "a", status: "conectado", connectedAt: null });
    expect(pickGatewayCard([ch("a", "whatsapp_gateway")], [{ channel_id: "a", status: "qualquer" }])).toEqual({ id: "a", status: "desconectado", connectedAt: null });
  });
  it("não confunde com o WhatsApp oficial: canal kind whatsapp (conectado) não aparece no card do gateway", () => {
    const official = [ch("o", "whatsapp", "conectado")];
    expect(pickGatewayCard(official, [{ channel_id: "o", status: "conectado" }])).toBeNull();
    expect(text(card(official))).toContain("Desconectado");
    expect(pickGatewayCard([...official, ch("g", "whatsapp_gateway")], [])).toEqual({ id: "g", status: "desconectado", connectedAt: null });
  });
  it("canal de ensaio é ignorado (mesma regra do provisionamento); vale o primeiro canal de gateway que não é de ensaio", () => {
    const rows = [ch("e", "whatsapp_gateway", "conectado", { f44_ensaio: true }), ch("g", "whatsapp_gateway", "desconectado")];
    expect(pickGatewayCard(rows, [])).toEqual({ id: "g", status: "desconectado", connectedAt: null });
    expect(pickGatewayCard([rows[0]], [])).toBeNull();
  });
  it("nada de credencial, segredo, chave ou endereço do gateway no HTML (nem o id da instância)", () => {
    for (const status of ["erro", "conectado", "aguardando_qr"]) {
      const html = card([ch("a", "whatsapp_gateway", status)], [{ channel_id: "a", status }], { phone: "+55 11 91234-5678" });
      expect(html).not.toMatch(/token|secret|ADMIN|apikey|127\.0\.0\.1|host\.docker|bot_token|webhook|instance_name|naya-/i);
    }
  });
});

describe("desconectar: telas", () => {
  const dv = (v: DisconnectView) => renderToStaticMarkup(createElement(GatewayDisconnectView, { view: v, onAsk: () => undefined, onConfirm: () => undefined, onCancel: () => undefined }));
  it("ocioso: só o botão; confirmar: pergunta antes e avisa que dá para conectar de novo", () => {
    expect(dv({ kind: "ocioso" })).toContain("Desconectar WhatsApp");
    const c = dv({ kind: "confirmar" });
    expect(text(c)).toContain("Desconectar este WhatsApp?"); expect(text(c)).toContain("conectar de novo"); expect(c).toContain("Cancelar"); expect(c).not.toContain("Desconectar WhatsApp</button>");
  });
  it("desconectando, pronto e erro", () => {
    expect(text(dv({ kind: "desconectando" }))).toContain("Desconectando"); expect(dv({ kind: "desconectando" })).not.toContain("<button");
    expect(text(dv({ kind: "pronto" }))).toContain("WhatsApp desconectado.");
    const e = dv({ kind: "erro", message: "Não foi possível desconectar o WhatsApp." });
    expect(text(e)).toContain("Não foi possível desconectar"); expect(e).toContain("Desconectar WhatsApp");
  });
});

const view = (v: FlowView) => renderToStaticMarkup(createElement(GatewayConnectView, { view: v, onClose: () => undefined, onRenew: () => undefined, onRetry: () => undefined }));
const QR = "data:image/png;base64,QR-DE-TESTE-AAAAAAAAAAAAAAAA";

describe("modal Conectar WhatsApp", () => {
  it("sempre com título, aviso de risco e botão de fechar", () => {
    for (const v of [{ kind: "provisionando" }, { kind: "preparando" }, { kind: "conectado" }, { kind: "erro", message: "x" }, { kind: "qr", qr: QR, count: 1, stale: false, notice: null, busy: false }] as FlowView[]) {
      const html = view(v);
      expect(html).toContain("Conectar WhatsApp"); expect(html).toContain(RISK_NOTICE); expect(html).toContain('aria-label="Fechar"'); expect(html).toContain('role="dialog"');
    }
  });
  it("provisionando e preparando: mensagem de andamento, sem QR", () => {
    expect(text(view({ kind: "provisionando" }))).toContain("Preparando a conexão"); expect(view({ kind: "provisionando" })).not.toContain("<img");
    expect(text(view({ kind: "preparando" }))).toContain("Gerando o código"); expect(view({ kind: "preparando" })).not.toContain("<img");
  });
  it("QR: imagem, os 4 passos, Aguardando leitura e Gerar novo código; com e sem count igual", () => {
    for (const count of [3, null]) {
      const html = view({ kind: "qr", qr: QR, count, stale: false, notice: null, busy: false });
      expect(html).toContain(`src="${QR}"`); expect(text(html)).toContain("Aguardando conexão"); expect(text(html)).toContain("Escaneie o QR Code com o WhatsApp"); expect(html).toContain("Gerar novo QR");
      for (const s of STEPS) expect(text(html)).toContain(s);
      expect(text(html)).toContain("O código muda de tempos em tempos");
      expect(html).not.toMatch(/count|data-qr/i); // o count não vai para a tela
      expect(PAIRING_CODE_ENABLED).toBe(false); expect(text(html)).not.toContain("Conectar com número de telefone"); // código de 8 letras escondido (falhou no teste real de 06/12)
    }
    expect(STEPS).toEqual(["Abra o WhatsApp no celular.", "Vá em “Aparelhos conectados”.", "Toque em “Conectar aparelho”.", "Escaneie o QR Code."]);
  });
  it("QR expirado: título QR Code expirado e Gerar novo QR; a imagem vencida some (ninguém escaneia um código morto)", () => {
    const html = view({ kind: "qr", qr: QR, count: 1, stale: true, notice: null, busy: false });
    expect(text(html)).toContain("QR Code expirado"); expect(html).toContain("Gerar novo QR"); expect(html).not.toContain("<img"); expect(html).not.toContain(QR); expect(text(html)).not.toContain("Aguardando conexão");
  });
  it("aviso de renovação e botão ocupado", () => {
    const html = view({ kind: "qr", qr: QR, count: 1, stale: false, notice: "Não foi possível gerar um novo código agora. Aguarde alguns minutos e tente novamente.", busy: true });
    expect(text(html)).toContain("Aguarde alguns minutos e tente novamente"); expect(html).toMatch(/<button[^>]*disabled[^>]*>Gerar novo QR<\/button>/);
    const stale = view({ kind: "qr", qr: QR, count: 1, stale: true, notice: "falhou", busy: true });
    expect(stale).toMatch(/<button[^>]*disabled[^>]*>Gerar novo QR<\/button>/); expect(text(stale)).toContain("falhou");
  });
  it("conectado: mensagem de sucesso e fechar, sem QR", () => {
    const html = view({ kind: "conectado" });
    expect(text(html)).toContain("WhatsApp conectado."); expect(html).not.toContain("<img");
  });
  it("erro: mensagem, Tentar de novo e Fechar, sem QR", () => {
    const html = view({ kind: "erro", message: "Não foi possível preparar a conexão do WhatsApp." });
    expect(text(html)).toContain("Não foi possível preparar"); expect(html).toContain("Tentar de novo"); expect(html).not.toContain("<img");
  });
  it("o QR aparece em preto sobre fundo branco (filtro só na apresentação; o src continua o recebido)", () => {
    const html = view({ kind: "qr", qr: QR, count: 1, stale: false, notice: null, busy: false });
    const img = html.match(/<img[^>]*>/)?.[0] ?? "";
    expect(img).toContain('style="filter:grayscale(1) contrast(10)"'); expect(img).toContain("bg-white"); expect(img).toContain(`src="${QR}"`);
    expect(img).toContain('width="256"'); expect(img).toContain('height="256"'); expect(img).toContain("p-2");
  });
  it("sem QR em atributos de dados, storage ou script: o QR só aparece no src da imagem", () => {
    const html = view({ kind: "qr", qr: QR, count: 1, stale: false, notice: null, busy: false });
    expect(html.split(QR).length - 1).toBe(1);
  });
});

describe("segurança e regressão", () => {
  const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
  const clientFiles = ["src/components/gateway-connect-dialog.tsx", "src/components/gateway-channel-card.tsx", "src/components/gateway-disconnect-button.tsx", "src/lib/gateway/connect-flow.ts", "src/lib/gateway/disconnect-flow.ts"];
  it("nenhum arquivo do cliente cita segredos, variáveis do servidor ou storage, e nenhum usa console", () => {
    for (const f of clientFiles) {
      const src = read(f).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
      expect(src, f).not.toMatch(/GATEWAY_ADMIN_KEY|GATEWAY_BASE_URL|GATEWAY_WEBHOOK|bot_token|webhook_secret|process\.env|localStorage|sessionStorage|console\.|@\/lib\/secrets|supabase\/admin/);
    }
  });
  it("o componente cliente não duplica o provisionamento: só recebe a action como parâmetro", () => {
    const src = read("src/components/gateway-connect-dialog.tsx");
    expect(src).not.toMatch(/provisionGatewayChannel|createInstance|setWebhook|from "@\/app\/c\//);
    expect(src).toContain("connect: ConnectAction");
  });
  it("a página de Canais mantém os cartões de WhatsApp e Instagram (sem Messenger nem Telegram) e acrescenta o do gateway à parte", () => {
    const page = read("src/app/c/[slug]/configuracoes/canais/page.tsx");
    expect(page).toContain('["whatsapp", "instagram"].map');
    expect(page).not.toMatch(/messenger/i);
    expect(page).toContain("<GatewayChannelCard");
    expect(page).toContain("disconnectWhatsApp"); // o desconectar do oficial segue igual
    expect(page).toContain('c.kind === "whatsapp" && /^\\d+$/.test(c.external_id ?? "")'); // a regra do oficial não mudou
  });
  it("o Desconectar do gateway só recebe a action como parâmetro e manda só o id do canal", () => {
    const src = read("src/components/gateway-disconnect-button.tsx");
    expect(src).toContain('form.set("channel_id", channelId)');
    expect(src).not.toMatch(/client_id|instance_name|instance|token|from "@\/app\/c\/|disconnectGateway|logout/);
  });
});
