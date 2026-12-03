// Mensagem de confirmação de agendamento (M3: editada só na máquina "Confirmação 24h antes"; Configurações → Conversas só mostra): gravação (sem migration), validação,
// restaurar o padrão, isolamento entre empresas, o editor e o que as páginas mostram. Banco simulado em memória; nenhuma rede.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ automations: [] as Row[], updateError: false, rlsBlocksUpdate: false, updates: [] as { id: unknown; client_id: unknown; steps: unknown }[], noop: async () => undefined }));

// Cliente do Supabase simulado só com o que a gravação e a página usam.
const fakeSupabase = {
  from: (table: string) => {
    const f: Row = {};
    let patch: Row | null = null;
    const q: Record<string, unknown> = {
      select: () => q,
      update: (p: Row) => { patch = p; return q; },
      eq: (c: string, v: unknown) => { f[c] = v; return q; },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: table === "automations" ? h.automations.find((a) => Object.entries(f).every(([k, v]) => a[k] === v)) ?? null : null }),
      then: (ok: (v: unknown) => unknown) => {
        if (patch) {
          if (h.updateError) return Promise.resolve({ error: { message: "falha" } }).then(ok);
          const row = h.automations.find((a) => Object.entries(f).every(([k, v]) => a[k] === v));
          if (h.rlsBlocksUpdate) return Promise.resolve({ data: [], error: null }).then(ok); // regra de acesso do banco: 0 linhas, sem erro
          h.updates.push({ id: f.id, client_id: f.client_id, steps: patch.steps });
          if (row) Object.assign(row, patch);
          return Promise.resolve({ data: row ? [{ id: row.id }] : [], error: null }).then(ok);
        }
        return Promise.resolve({ data: [] }).then(ok);
      },
    };
    return q;
  },
};

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));
vi.mock("@/lib/data", () => ({ getClientBySlug: async () => ({ id: "emp-a", slug: "emp-a", name: "Empresa A" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeSupabase }));
vi.mock("@/app/c/[slug]/configuracoes/actions", () => ({
  addCloseReason: h.noop, deleteMenuItem: h.noop, deleteQuickReply: h.noop, saveMenuItem: h.noop, saveMenuSettings: h.noop, saveQuickReply: h.noop, toggleCloseReason: h.noop,
  saveEmailRequestModeConversas: h.noop, saveEmailRequestTextConversas: h.noop, saveEncerramentoText: h.noop, toggleEncerramento: h.noop,
}));
vi.mock("@/app/c/[slug]/maquinas/actions", () => ({ saveConfirmacaoText: h.noop }));

import ConversationSettings from "@/app/c/[slug]/configuracoes/conversas/page";
import { ConfirmacaoMessageField } from "@/components/confirmacao-message-field";
import { CONFIRMACAO_DEFAULT_TEXT, CONFIRMACAO_LEGACY_SEED, CONFIRMACAO_VARS } from "@/lib/confirmacao-chat-rules";
import { saveConfirmacaoMessage } from "@/lib/confirmacao-config";

const A = "emp-a", B = "emp-b";
const NUMERADA = "Oi, {primeiro_nome}! {servico} em {data}, às {hora}.\n\n1. Confirmar agendamento\n2. Reagendar\n3. Cancelar";
const row = (id: string, client_id: string, kind: string, text: string, extra: Row = {}) => ({ id, client_id, kind, active: true, created_at: "2026-10-01", steps: [{ text, delay_minutes: 0, ...extra }] });
const stepsOf = (id: string) => (h.automations.find((a) => a.id === id)!.steps as Row[]);
const save = (client: string, text: string, restore = false) => saveConfirmacaoMessage(fakeSupabase as never, client, { text, restore });

beforeEach(() => {
  h.updateError = false; h.rlsBlocksUpdate = false; h.updates.length = 0;
  h.automations = [row("conf-a", A, "confirmacao", CONFIRMACAO_LEGACY_SEED), row("lemb-a", A, "lembrete", "Lembrete {hora}"), row("conf-b", B, "confirmacao", "Texto da B {hora}")];
});

describe("gravação da mensagem de confirmação", () => {
  it("salva o texto (sem espaços nas pontas) no passo da máquina de confirmação, preservando as outras chaves do passo", async () => {
    h.automations[0] = row("conf-a", A, "confirmacao", "x", { delay_minutes: 15, channels: ["whatsapp"] });
    const r = await save(A, `  ${NUMERADA}  `);
    expect(r).toEqual({ ok: true, message: "Mensagem salva." });
    expect(stepsOf("conf-a")).toEqual([{ text: NUMERADA, delay_minutes: 15, channels: ["whatsapp"] }]);
    expect(h.updates).toEqual([{ id: "conf-a", client_id: A, steps: stepsOf("conf-a") }]);
  });
  it("só mexe na máquina de confirmação da PRÓPRIA empresa: outra empresa e o lembrete da mesma empresa ficam intactos", async () => {
    await save(A, NUMERADA);
    expect(stepsOf("conf-b")[0].text).toBe("Texto da B {hora}");
    expect(stepsOf("lemb-a")[0].text).toBe("Lembrete {hora}");
    await save(B, "Outra mensagem da B: {hora}\n1. a\n2. b\n3. c");
    expect(stepsOf("conf-a")[0].text).toBe(NUMERADA);
    expect(h.updates.every((u) => u.client_id === A || u.client_id === B)).toBe(true);
    expect(h.updates.filter((u) => u.id === "conf-b")).toHaveLength(1);
  });
  it("restaurar grava o texto padrão com as três opções, mesmo sem texto digitado", async () => {
    const r = await save(A, "", true);
    expect(r).toEqual({ ok: true, message: "Texto padrão restaurado." });
    expect(stepsOf("conf-a")[0].text).toBe(CONFIRMACAO_DEFAULT_TEXT);
    expect(CONFIRMACAO_DEFAULT_TEXT).toContain("1. Confirmar agendamento\n2. Reagendar\n3. Cancelar");
  });
  it.each([
    ["vazio", "   ", /Escreva/],
    ["variável que não existe", "Oi {apelido}!\n1. a\n2. b\n3. c", /não existe: \{apelido\}/],
    ["chaves duplas", "Oi {{primeiro_nome}}!", /uma chave de cada lado/],
    ["chave solta", "Oi {primeiro_nome", /solta/],
    ["texto longo demais", "a".repeat(1001), /máximo é 1000/],
  ])("recusa %s e não grava nada", async (_n, text, problem) => {
    const r = await save(A, text);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(problem);
    expect(h.updates).toHaveLength(0);
    expect(stepsOf("conf-a")[0].text).toBe(CONFIRMACAO_LEGACY_SEED);
  });
  it("texto sem as opções numeradas é salvo, com o aviso de que o cliente só poderá responder por texto", async () => {
    const r = await save(A, "Oi {primeiro_nome}, confirma {hora}? Responda sim ou não.");
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/^Mensagem salva\. Atenção: sem as opções 1, 2 e 3/);
    expect(stepsOf("conf-a")[0].text).toBe("Oi {primeiro_nome}, confirma {hora}? Responda sim ou não.");
  });
  it("falha do banco: erro claro, sem sucesso falso", async () => {
    h.updateError = true;
    expect(await save(A, NUMERADA)).toEqual({ ok: false, message: "Não foi possível salvar a mensagem." });
  });
  it("perfil sem permissão de Máquinas (o banco atinge 0 linhas, sem erro): NÃO diz que salvou", async () => {
    h.rlsBlocksUpdate = true;
    const r = await save(A, NUMERADA);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/não tem permissão para alterar as máquinas/);
    expect(stepsOf("conf-a")[0].text).toBe(CONFIRMACAO_LEGACY_SEED);
  });
  it("empresa sem máquina de confirmação: erro, nada é criado", async () => {
    h.automations = [];
    expect(await save(A, NUMERADA)).toEqual({ ok: false, message: "Não encontrei a máquina de confirmação desta empresa." });
    expect(h.updates).toHaveLength(0);
  });
});

describe("a ação do formulário (na máquina)", () => {
  const src = readFileSync(join(process.cwd(), "src/app/c/[slug]/maquinas/actions.ts"), "utf8");
  const fn = src.slice(src.indexOf("export async function saveConfirmacaoText"), src.indexOf("// Qual pesquisa a automação de NPS envia"));
  it("a empresa e a permissão de Máquinas saem da sessão (context); a máquina é conferida (id da empresa e tipo confirmação)", () => {
    expect(fn).toContain("const { supabase, client, back } = await context(form);");
    expect(fn).toContain('.eq("id", id).eq("client_id", client.id)');
    expect(fn).toContain('automation.kind !== "confirmacao"');
    expect(fn).toContain("saveConfirmacaoMessage(supabase, client.id,");
    expect(fn).not.toMatch(/form\.get\("client_id"\)|str\(form, "client_id"/);
    expect(fn).toContain('restore: form.get("restore") === "1"');
  });
  it("Configurações não grava mais a mensagem; a tela de Máquinas valida a mesma regra e mostra o mesmo texto resolvido", () => {
    expect(readFileSync(join(process.cwd(), "src/app/c/[slug]/configuracoes/actions.ts"), "utf8")).not.toContain("saveConfirmacaoMessage");
    expect(readFileSync(join(process.cwd(), "src/lib/automacoes-rules.ts"), "utf8")).toContain('kind === "confirmacao") return confirmacaoTextError(text)');
    const page = readFileSync(join(process.cwd(), "src/app/c/[slug]/maquinas/[id]/page.tsx"), "utf8");
    expect(page).toContain('a.kind === "confirmacao" ? resolveConfirmacaoText(storedText)');
    expect(page).toContain("<ConfirmacaoMessageField slug={slug} id={a.id} text={text} back={back} />");
  });
});

describe("o editor", () => {
  const html = (text: string) => renderToStaticMarkup(createElement(ConfirmacaoMessageField, { slug: "emp-a", id: "conf-a", text }));
  it("mostra o texto, um botão por informação permitida, a prévia, salvar e restaurar o padrão", () => {
    const out = html(CONFIRMACAO_DEFAULT_TEXT);
    expect(out).toContain('name="slug" value="emp-a"');
    expect(out).toContain('name="id" value="conf-a"');
    expect(out).toContain('name="text"');
    for (const v of Object.values(CONFIRMACAO_VARS)) expect(out).toContain(`>${v.label}</button>`);
    expect(out).toContain("Como o cliente vai ver (exemplo)");
    expect(out).toContain("Olá, Carla! 💜"); // prévia com os dados de exemplo
    expect(out).toContain("Salvar mensagem");
    expect(out).toMatch(/<button[^>]*name="restore"[^>]*value="1"[^>]*formNoValidate[^>]*>Restaurar texto padrão<\/button>|<button[^>]*formNoValidate[^>]*name="restore"/);
    expect(out).toContain('maxLength="1000"');
  });
  it("avisa quando o texto não mostra as opções numeradas e confirma quando mostra", () => {
    expect(html(CONFIRMACAO_DEFAULT_TEXT)).toContain('data-numbered="sim"');
    const sem = html("Oi {primeiro_nome}, confirma?");
    expect(sem).toContain('data-numbered="nao"');
    expect(sem).toContain("só poderá responder por texto");
  });
  it("não envia o id da empresa no formulário: só o slug da tela e o id da máquina (conferido no servidor)", () => {
    const out = html("x");
    expect(out).not.toMatch(/name="(client_id|automation_id)"/);
  });
});

describe("a página Configurações → Conversas", () => {
  const page = async () => renderToStaticMarkup(await ConversationSettings({ params: Promise.resolve({ slug: "emp-a" }), searchParams: Promise.resolve({}) } as never));
  it("mostra 'Respostas automáticas' → 'Confirmação de agendamento' com o texto salvo da empresa", async () => {
    h.automations[0] = row("conf-a", A, "confirmacao", NUMERADA);
    const out = await page();
    expect(out).toContain("Respostas automáticas");
    expect(out).toContain('data-auto-reply="confirmacao"');
    expect(out).toContain("Confirmação de agendamento");
    expect(out).toContain("1. Confirmar agendamento");
    expect(out).toContain("(ligada;");
    expect(out).toContain('href="/c/emp-a/maquinas"');
  });
  it("M3: o texto aparece só para leitura, com o link 'Editar em Máquinas' para a mensagem da máquina; sem formulário nem botão de salvar", async () => {
    h.automations[0] = row("conf-a", A, "confirmacao", NUMERADA);
    const out = await page();
    expect(out).toContain("data-confirmacao-text");
    expect(out).toContain('href="/c/emp-a/maquinas/conf-a#mensagem"');
    expect(out).toContain("Editar em Máquinas");
    const section = out.split('data-auto-reply="confirmacao"')[1].split("</section>")[0];
    expect(section).not.toContain("<form");
    expect(section).not.toContain("<textarea");
    expect(out).toContain("data-email-request-field"); // o cadastro do e-mail voltou a ser editado aqui (núcleo do piloto, 03/12/2026: Máquinas fora)
    expect(out).toContain("data-email-request-mode");
  });
  it("sem personalização (texto automático antigo) mostra o texto padrão, o mesmo que o cliente recebe", async () => {
    const out = await page();
    expect(out).toContain("Seu horário de {servico} está marcado para {data}, às {hora}.");
    expect(out).not.toContain("Passando para confirmar seu horário");
  });
  it("máquina desligada aparece como desligada; empresa sem máquina de confirmação não mostra a seção", async () => {
    h.automations[0].active = false;
    expect(await page()).toContain("(desligada;");
    h.automations = [];
    expect(await page()).not.toContain('data-auto-reply="confirmacao"');
  });
  it("só enxerga a máquina da própria empresa (a consulta é filtrada por client_id)", async () => {
    h.automations = [row("conf-b", B, "confirmacao", "Texto da B {hora}")];
    expect(await page()).not.toContain("Texto da B");
  });
});
