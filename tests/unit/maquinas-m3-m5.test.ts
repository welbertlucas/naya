// M3 e M5 (docs/DESENHO_RADAR_CAMPANHAS.md): a mensagem da confirmação se edita só em Máquinas; o e-mail individual sai só pela ficha do contato.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("M3: confirmação 24h editada só em Máquinas", () => {
  it("Conversas mostra o texto sem editar, com o link para a máquina; o pedido de e-mail também (cartão em Máquinas)", () => {
    const conv = src("src/app/c/[slug]/configuracoes/conversas/page.tsx");
    expect(conv).not.toContain("ConfirmacaoMessageField");
    expect(conv).toContain("Editar em Máquinas");
    expect(conv).toContain("/maquinas/${confirmacao.id}#mensagem");
    expect(conv).not.toContain("EmailRequestMessageField");
    expect(conv).toContain("/maquinas/pedido-email#mensagem");
  });
  it("a página da máquina usa o editor da confirmação (prévia, opções 1 a 3, restaurar padrão); as outras máquinas, o campo de sempre", () => {
    const page = src("src/app/c/[slug]/maquinas/[id]/page.tsx");
    expect(page).toContain('a.kind === "confirmacao"');
    expect(page).toContain("<ConfirmacaoMessageField slug={slug} id={a.id} text={text} back={back} />");
    expect(page).toContain("<AutomationTextField");
  });
  it("Configurações não tem mais a ação que gravava a mensagem", () => {
    expect(src("src/app/c/[slug]/configuracoes/actions.ts")).not.toContain("saveConfirmacaoMessage");
    expect(src("src/components/confirmacao-message-field.tsx")).toContain("saveConfirmacaoText");
  });
});

describe("M5: e-mail individual só pela ficha do contato", () => {
  it("o E-mail Marketing não tem mais o cartão 'Envio individual' nem o botão 'Enviar a um contato'", () => {
    const page = src("src/app/c/[slug]/campanhas/email-marketing/page.tsx");
    expect(page).not.toContain("Envio individual");
    expect(page).not.toContain("Enviar a um contato");
    expect(page).toContain("Remetente");
    expect(page).toContain("Logo no e-mail");
  });
  it("a tela de envio sem ?contato= volta para Contatos; não há mais busca de contato nela", () => {
    const page = src("src/app/c/[slug]/campanhas/email-marketing/individual/page.tsx");
    expect(page).toContain("if (!contactId) redirect(`/c/${slug}/contatos`);");
    expect(page).not.toContain("Buscar contato");
    expect(page).not.toContain("Escolher");
  });
  it("a ficha do contato continua com o botão que abre o envio", () => {
    expect(src("src/app/c/[slug]/contatos/[id]/page.tsx")).toContain("/campanhas/email-marketing/individual?contato=${id}");
  });
});
