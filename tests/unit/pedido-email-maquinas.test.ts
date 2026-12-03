// Cadastro do e-mail do contato (antes "Pedido de e-mail"): cartão em Máquinas, na camada "Primeiro atendimento" (antes: opções em Configurações › Atendimento e texto em Conversas).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EMAIL_REQUEST_MODES, emailRequestFlags, emailRequestMode, isEmailRequestMode, modeOnToggle } from "@/lib/email-request-mode";
import { leadSettings } from "@/lib/lead-rules";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("modos do pedido de e-mail", () => {
  it("as duas opções que já existiam viram três situações; sem configuração gravada vale o padrão (logo no início)", () => {
    expect(emailRequestMode(null)).toBe("inicio");
    expect(emailRequestMode({})).toBe("inicio");
    expect(emailRequestMode({ lead_email_enabled: true, lead_email_required: false })).toBe("inicio");
    expect(emailRequestMode({ lead_email_enabled: true, lead_email_required: true })).toBe("depois");
    expect(emailRequestMode({ lead_email_enabled: false, lead_email_required: false })).toBe("off");
    expect(emailRequestMode({ lead_email_enabled: false, lead_email_required: true })).toBe("off");
  });
  it("o que se grava para cada situação continua entendido pelas regras do cadastro (lead-rules)", () => {
    expect(leadSettings(emailRequestFlags("inicio"))).toMatchObject({ emailEnabled: true, emailRequired: false });
    expect(leadSettings(emailRequestFlags("depois"))).toMatchObject({ emailEnabled: true, emailRequired: true });
    expect(leadSettings(emailRequestFlags("off")).emailEnabled).toBe(false);
  });
  it("desligar só desliga (guarda o 'depois'); ligar volta ao modo que tinha, ou ao início", () => {
    expect(emailRequestFlags("off")).toEqual({ lead_email_enabled: false });
    expect(modeOnToggle(false, { lead_email_enabled: true, lead_email_required: true })).toBe("off");
    expect(modeOnToggle(true, { lead_email_enabled: false, lead_email_required: true })).toBe("depois");
    expect(modeOnToggle(true, { lead_email_enabled: false, lead_email_required: false })).toBe("inicio");
    expect(modeOnToggle(true, null)).toBe("inicio");
  });
  it("só os três modos são aceitos e todos têm texto de tela", () => {
    for (const k of ["off", "inicio", "depois"]) expect(isEmailRequestMode(k), k).toBe(true);
    for (const k of ["", "sempre", undefined, null, 1]) expect(isEmailRequestMode(k), String(k)).toBe(false);
    expect(EMAIL_REQUEST_MODES.map((m) => m.key).sort()).toEqual(["depois", "inicio", "off"]);
    for (const m of EMAIL_REQUEST_MODES) expect(m.label.length).toBeGreaterThan(5);
  });
});

describe("cartão no quadro de Máquinas", () => {
  const board = src("src/app/c/[slug]/maquinas/page.tsx");
  it("aparece na camada Primeiro atendimento, com interruptor, e leva à página própria", () => {
    expect(board).toContain('{layer.key === "primeiro" && pedidoEmailCard}');
    expect(board).toContain('name: "Cadastro do e-mail do contato"');
    expect(board).toContain('toggle: "pedido_email"');
    expect(board).toContain("href: `${base}/pedido-email`");
    expect(board).toContain("toggleEmailRequest");
    expect(board).toContain('.from("client_settings").select("lead_email_enabled, lead_email_required")');
  });
});

describe("ações do cartão", () => {
  const a = src("src/app/c/[slug]/maquinas/actions.ts");
  const fn = a.slice(a.indexOf("async function writeEmailRequest"), a.indexOf("// Qual pesquisa a automação de NPS envia"));
  it("gravam em client_settings só da empresa conferida e dizem a verdade quando o banco não deixa gravar", () => {
    expect(fn).toContain("const { supabase, client } = await context(form);");
    expect(fn).toContain('.update(flags).eq("client_id", client.id).select("client_id")');
    expect(fn).toContain("o seu perfil não tem permissão para alterar estas configurações");
    expect(fn).not.toContain("createAdminClient"); // a permissão de Configurações é a do banco, não se contorna
  });
  it("o modo vem só dos três valores conhecidos e o texto usa a mesma validação e o 'restaurar padrão'", () => {
    expect(fn).toContain("isEmailRequestMode(mode) ? emailRequestFlags(mode) : null");
    expect(fn).toContain('restore: form.get("restore") === "1"');
    expect(fn).toContain("saveEmailRequestMessage(supabase, client.id,");
  });
});

describe("página do cartão, Conversas e Atendimento", () => {
  it("a página mostra os três modos e o editor da mensagem; sem a permissão de Configurações só mostra", () => {
    const page = src("src/app/c/[slug]/maquinas/pedido-email/page.tsx");
    expect(page).toContain('hasPerm(perms, "automacoes")');
    expect(page).toContain('const canEdit = hasPerm(perms, "configuracoes");');
    expect(page).toContain("EMAIL_REQUEST_MODES.map(");
    expect(page).toContain("<EmailRequestMessageField slug={slug} text={text} />");
    expect(page).toContain("data-email-request-text");
    expect(page).toContain('title="Cadastro do e-mail do contato"');
  });
  it("Conversas edita o cadastro do e-mail (núcleo do piloto, 03/12/2026) e Atendimento deixou de ter as opções (e o salvar do Atendimento não mexe mais nelas)", () => {
    expect(src("src/app/c/[slug]/configuracoes/conversas/page.tsx")).toContain("saveEmailRequestModeConversas");
    const att = src("src/app/c/[slug]/configuracoes/atendimento/page.tsx");
    expect(att).not.toContain('name="lead_email_enabled"');
    expect(att).not.toContain('name="lead_email_required"');
    expect(att).toContain("/configuracoes/conversas");
    expect(att).toContain("Cadastro do e-mail do contato");
    const cfg = src("src/app/c/[slug]/configuracoes/actions.ts");
    expect(cfg).not.toMatch(/lead_email_(enabled|required):/); // o update do Atendimento não grava mais as opções do pedido de e-mail
    expect(cfg).not.toContain('form.get("lead_email_enabled")');
    expect(cfg).toContain("export async function saveEmailRequestTextConversas"); // a mensagem se edita em Conversas, pelo mesmo saveEmailRequestMessage de Máquinas
    expect(src("src/components/email-request-message-field.tsx")).toContain("saveEmailRequestText");
  });
});
