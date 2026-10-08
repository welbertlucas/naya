// F44: card "WhatsApp Gateway" e telas do modal, renderizados no servidor (sem navegador). Nada de rede nem de action real.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { GatewayChannelCard, pickGatewayCard } from "@/components/gateway-channel-card";
import { GatewayConnectView, RISK_NOTICE, STEPS } from "@/components/gateway-connect-dialog";
import type { FlowView } from "@/lib/gateway/connect-flow";

const connect = vi.fn(async () => { throw new Error("a action real não deve rodar na renderização"); });
const ch = (id: string, kind: string, status = "desconectado", settings: unknown = {}) => ({ id, kind, name: "Canal", status, settings });
const card = (channels: ReturnType<typeof ch>[], instances: { channel_id: string; status: string }[] = []) =>
  renderToStaticMarkup(createElement(GatewayChannelCard, { slug: "empresa-a", card: pickGatewayCard(channels, instances), connect }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("card WhatsApp Gateway", () => {
  it("sem canal: Não conectado e botão Conectar WhatsApp", () => {
    const html = card([]);
    expect(html).toContain("WhatsApp Gateway"); expect(html).toContain("Conecte um WhatsApp usando um aparelho celular.");
    expect(text(html)).toContain("Não conectado"); expect(html).toContain("Conectar WhatsApp"); expect(html).not.toContain("Reconectar");
    expect(html).toContain(RISK_NOTICE);
  });
  it("canal desconectado: Desconectado e Reconectar", () => {
    const html = card([ch("a", "whatsapp_gateway")], [{ channel_id: "a", status: "desconectado" }]);
    expect(text(html)).toContain("Desconectado"); expect(html).toContain("Reconectar"); expect(html).not.toContain("Conectar WhatsApp");
  });
  it("aguardando QR: Aguardando conexão (vem de gateway_instances; o espelho do canal diria desconectado) e Reconectar", () => {
    const html = card([ch("a", "whatsapp_gateway", "desconectado")], [{ channel_id: "a", status: "aguardando_qr" }]);
    expect(text(html)).toContain("Aguardando conexão"); expect(html).toContain("Reconectar");
  });
  it("conectado: Conectado, sem botão de conectar e sem Desconectar (fica para outra fatia)", () => {
    const html = card([ch("a", "whatsapp_gateway", "conectado")], [{ channel_id: "a", status: "conectado" }]);
    expect(text(html)).toContain("Conectado"); expect(html).not.toContain("Reconectar"); expect(html).not.toContain("Conectar WhatsApp"); expect(html).not.toContain("Desconectar");
  });
  it("erro: Com erro e Reconectar", () => {
    const html = card([ch("a", "whatsapp_gateway", "erro")], [{ channel_id: "a", status: "erro" }]);
    expect(text(html)).toContain("Com erro"); expect(html).toContain("Reconectar");
  });
  it("sem linha em gateway_instances cai no espelho do canal; estado desconhecido vira desconectado", () => {
    expect(pickGatewayCard([ch("a", "whatsapp_gateway", "conectado")], [])).toEqual({ id: "a", status: "conectado" });
    expect(pickGatewayCard([ch("a", "whatsapp_gateway")], [{ channel_id: "a", status: "qualquer" }])).toEqual({ id: "a", status: "desconectado" });
  });
  it("não confunde com o WhatsApp oficial: canal kind whatsapp (conectado) não aparece no card do gateway", () => {
    const official = [ch("o", "whatsapp", "conectado")];
    expect(pickGatewayCard(official, [{ channel_id: "o", status: "conectado" }])).toBeNull();
    expect(text(card(official))).toContain("Não conectado");
    const both = pickGatewayCard([...official, ch("g", "whatsapp_gateway")], []);
    expect(both).toEqual({ id: "g", status: "desconectado" });
  });
  it("canal de ensaio é ignorado (mesma regra do provisionamento); vale o primeiro canal de gateway que não é de ensaio", () => {
    const rows = [ch("e", "whatsapp_gateway", "conectado", { f44_ensaio: true }), ch("g", "whatsapp_gateway", "desconectado")];
    expect(pickGatewayCard(rows, [])).toEqual({ id: "g", status: "desconectado" });
    expect(pickGatewayCard([rows[0]], [])).toBeNull();
  });
  it("nada de credencial, segredo, chave ou endereço do gateway no HTML", () => {
    const html = card([ch("a", "whatsapp_gateway", "erro")], [{ channel_id: "a", status: "erro" }]);
    expect(html).not.toMatch(/token|secret|ADMIN|apikey|127\.0\.0\.1|host\.docker|bot_token|webhook/i);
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
      expect(html).toContain(`src="${QR}"`); expect(text(html)).toContain("Aguardando leitura"); expect(html).toContain("Gerar novo código");
      for (const s of STEPS) expect(text(html)).toContain(s);
      expect(text(html)).toContain("O código muda de tempos em tempos");
      expect(html).not.toMatch(/count|data-qr/i); // o count não vai para a tela
    }
    expect(STEPS).toEqual(["Abra o WhatsApp no celular.", "Vá em “Aparelhos conectados”.", "Toque em “Conectar aparelho”.", "Escaneie o QR Code."]);
  });
  it("QR vencido, aviso de renovação e botão ocupado", () => {
    expect(text(view({ kind: "qr", qr: QR, count: 1, stale: true, notice: null, busy: false }))).toContain("O código pode ter expirado");
    const html = view({ kind: "qr", qr: QR, count: 1, stale: false, notice: "Não foi possível gerar um novo código agora. Aguarde alguns minutos e tente novamente.", busy: true });
    expect(text(html)).toContain("Aguarde alguns minutos e tente novamente"); expect(html).toMatch(/<button[^>]*disabled[^>]*>Gerar novo código<\/button>/);
  });
  it("conectado: mensagem de sucesso e fechar, sem QR", () => {
    const html = view({ kind: "conectado" });
    expect(text(html)).toContain("WhatsApp conectado."); expect(html).not.toContain("<img");
  });
  it("erro: mensagem, Tentar de novo e Fechar, sem QR", () => {
    const html = view({ kind: "erro", message: "Não foi possível preparar a conexão do WhatsApp." });
    expect(text(html)).toContain("Não foi possível preparar"); expect(html).toContain("Tentar de novo"); expect(html).not.toContain("<img");
  });
  it("sem QR em atributos de dados, storage ou script: o QR só aparece no src da imagem", () => {
    const html = view({ kind: "qr", qr: QR, count: 1, stale: false, notice: null, busy: false });
    expect(html.split(QR).length - 1).toBe(1);
  });
});

describe("segurança e regressão", () => {
  const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
  const clientFiles = ["src/components/gateway-connect-dialog.tsx", "src/components/gateway-channel-card.tsx", "src/lib/gateway/connect-flow.ts"];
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
  it("a página de Canais mantém os quatro cartões de sempre e acrescenta o do gateway à parte", () => {
    const page = read("src/app/c/[slug]/configuracoes/canais/page.tsx");
    expect(page).toContain('["whatsapp", "instagram", "telegram", "messenger"].map');
    expect(page).toContain("<GatewayChannelCard");
    expect(page).toContain("disconnectWhatsApp"); // o desconectar do oficial segue igual
    expect(page).toContain('c.kind === "whatsapp" && /^\\d+$/.test(c.external_id ?? "")'); // a regra do oficial não mudou
  });
  it("não existe Desconectar do gateway nesta fatia", () => {
    expect(read("src/components/gateway-channel-card.tsx")).not.toContain("Desconectar");
    expect(read("src/components/gateway-connect-dialog.tsx")).not.toContain("Desconectar");
  });
});
