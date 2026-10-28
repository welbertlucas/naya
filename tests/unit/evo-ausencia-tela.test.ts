// Máquina "Ativos sem passagem": quadro, página da máquina, ações e as ligações no conector e no motor.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTOMATION_INFO, BOARD_OPTIONAL, BOARD_ORDER } from "@/lib/automacoes-board";
import { AUTOMATION_VARS, automationTextError, ausenciaTextError } from "@/lib/automacoes-rules";
import { machineNeedsAgenda } from "@/lib/maquinas-rules";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("quadro", () => {
  it("é uma máquina de sistema do relacionamento, só aparece com o conector EVO e não depende da Agenda", () => {
    expect(AUTOMATION_INFO.ativos_sem_passagem).toMatchObject({ layer: "depois", name: "Ativos sem passagem (EVO)", editable: true });
    expect(BOARD_ORDER).toContain("ativos_sem_passagem");
    expect(BOARD_OPTIONAL.has("ativos_sem_passagem")).toBe(true);
    expect(machineNeedsAgenda({ kind: "ativos_sem_passagem" })).toBe(false);
  });
  it("as variáveis do botão 'Inserir' existem todas (nome, nome completo, empresa e dias)", () => {
    const vars = AUTOMATION_INFO.ativos_sem_passagem.variables;
    expect(vars).toEqual(["primeiro_nome", "nome", "empresa", "dias"]);
    for (const v of vars) expect(AUTOMATION_VARS[v], v).toBeTruthy();
    expect(AUTOMATION_VARS.dias.example).toBe("14");
  });
  it("o cartão mostra os dias da máquina e a página deixa escolher de 3 a 90", () => {
    expect(src("src/app/c/[slug]/maquinas/page.tsx")).toContain("Aluno ativo sem passar na catraca há ${ausenciaDays(a.steps)} dias");
    const page = src("src/app/c/[slug]/maquinas/[id]/page.tsx");
    expect(page).toContain('a.kind === "ativos_sem_passagem"');
    expect(page).toContain("min={AUSENCIA.minDays} max={AUSENCIA.maxDays}");
    expect(page).toContain("action={saveAusenciaDias}");
    expect(page).toContain("no máximo 100 por dia");
  });
});

describe("texto da mensagem", () => {
  it("aceita as quatro informações e recusa variável que não existe, chave solta ou duplicada, texto vazio e longo demais", () => {
    expect(automationTextError("ativos_sem_passagem", "Oi, {primeiro_nome} ({nome})! A {empresa} sente sua falta há {dias} dias.")).toBeNull();
    expect(automationTextError("ativos_sem_passagem", "Oi {plano}")).toMatch(/\{plano\} não existe/);
    expect(automationTextError("ativos_sem_passagem", "Oi {primeiro_nome")).toMatch(/chave solta/);
    expect(automationTextError("ativos_sem_passagem", "Oi {{primeiro_nome}}")).toMatch(/não existe|chave solta/);
    expect(automationTextError("ativos_sem_passagem", "   ")).toMatch(/Escreva o texto/);
    expect(ausenciaTextError("a".repeat(1001))).toMatch(/1000/);
    expect(ausenciaTextError("a".repeat(1000))).toBeNull();
  });
  it("as outras máquinas seguem como estavam (o texto delas não passa por esta regra)", () => {
    expect(automationTextError("encerramento", "Oi {qualquer}")).toBeNull();
  });
});

describe("ações", () => {
  const a = src("src/app/c/[slug]/maquinas/actions.ts");
  it("saveAusenciaDias valida de 3 a 90, só vale para esta máquina e diz a verdade se o banco recusar", () => {
    const fn = a.slice(a.indexOf("export async function saveAusenciaDias"), a.indexOf("// Qual pesquisa a automação de NPS envia"));
    expect(fn).toContain("validAusenciaDays(days)");
    expect(fn).toContain('automation.kind !== "ativos_sem_passagem"');
    expect(fn).toContain('.eq("id", id).eq("client_id", client.id).select("id")');
    expect(fn).toContain("o seu perfil não tem permissão");
    expect(fn).toContain("{ ...prevStep, days }"); // o texto é preservado
  });
  it("ligar e desligar dizem o que acontece", () => {
    expect(a).toContain("quem já estava ausente antes não recebe");
    expect(a).toContain("as que já estavam na fila são puladas");
  });
  it("salvar o texto preserva os dias (o passo é remontado com o que já tinha)", () => {
    expect(a).toContain("steps: [{ ...prevStep, text }]");
  });
});

describe("conector e motor", () => {
  it("depois de cada leitura o conector cria as execuções (sem falha da rodada) e registra quantas", () => {
    const d = src("src/lib/evo/data.ts");
    expect(d).toContain("const ausencias = r.failure ? { created: 0, sem_contato: 0 } : await createAbsenceRuns(db, c, t.day, now);");
    expect(d).toContain("last_result: { ausencias: ausencias.created, ausencias_sem_contato: ausencias.sem_contato,");
    expect(d).toContain("absence_since");
  });
  it("o motor trata o tipo novo e reconfere as regras na hora do envio", () => {
    const m = src("src/lib/automations.ts");
    expect(m).toContain('if (automation.kind === "ativos_sem_passagem") return processAusencia(db, run,');
    const fn = m.slice(m.indexOf("async function processAusencia"), m.indexOf("// Encerramento automático de conversa por inatividade:"));
    for (const piece of ["AUSENCIA_REASON.desligada", "AUSENCIA_REASON.passou", "AUSENCIA_REASON.inativo", "AUSENCIA_REASON.optOut", "AUSENCIA_REASON.semContato", "AUSENCIA_REASON.semConversa", "isQuietNow(", "isBusinessOpen(", "AUSENCIA.dailyCap", "findWhatsAppConversation(", "hasUnfilledVariable(", "sendFromRun("]) expect(fn, piece).toContain(piece);
  });
  it("o envio usa o mesmo caminho das outras máquinas (modo teste, janela e tentativas valem) e não manda nada para o navegador decidir", () => {
    const fn = src("src/lib/automations.ts");
    expect(fn).toContain("const out = await sendFromRun(db, run, conv.id, { text: message }, { author: \"sistema\" });");
    const outbound = src("src/lib/evo/outbound.ts");
    expect(outbound).not.toContain("form");
    for (const proibido of ['.insert(', 'from("conversations")', 'from("contact_identities")', 'from("channels")']) expect(outbound, proibido).not.toContain(proibido); // não abre conversa, não cria identidade nem escolhe canal
  });
});

describe("primeiro contato", () => {
  it("a máquina só vale para quem já escreveu: o conector filtra por first_contact_at e o motor confere de novo", () => {
    expect(src("src/lib/evo/ausencia-data.ts")).toContain('.not("first_contact_at", "is", null)');
    expect(src("src/lib/automations.ts")).toContain("if (!contact?.first_contact_at) return skip(AUSENCIA_REASON.semContato);");
  });
  it("a ficha do contato mostra a data e o canal do primeiro contato, ou 'ainda não escreveu'", () => {
    const page = src("src/app/c/[slug]/contatos/[id]/page.tsx");
    expect(page).toContain("first_contact_at, first_contact_channel");
    expect(page).toContain("data-primeiro-contato");
    expect(page).toContain("ainda não escreveu");
  });
  it("a migration registra uma vez, só com mensagem do contato, por gatilho em messages", () => {
    const up = src("supabase/migrations/20261214000026_primeiro_contato.sql");
    expect(up).toContain("new.direction = 'in' and new.author = 'contato'");
    expect(up).toContain("c.first_contact_at is null");
    expect(up).toContain("create trigger messages_first_contact after insert on public.messages");
  });
});
