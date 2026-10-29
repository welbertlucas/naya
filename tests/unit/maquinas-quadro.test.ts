// Quadro único de Máquinas: as 6 camadas na ordem definida e os modelos de E-mail Marketing (só preenchem o formulário).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTOMATION_INFO, BOARD_LAYERS, BOARD_OPTIONAL, BOARD_ORDER } from "@/lib/automacoes-board";
import { EMAIL_MACHINE_MODELS, describeFilters, isSchedule, validateTemplate } from "@/lib/email-marketing-rules";
import { LOCKED_KIND, automationToggleError } from "@/lib/automacoes-rules";
import { MACHINE_LAYERS } from "@/lib/maquinas-rules";

describe("Camadas do quadro", () => {
  it("são 5, sem numeração e na ordem: primeiro atendimento, antes, durante, relacionamento (chave depois), e-mail marketing", () => {
    expect(BOARD_LAYERS.map((l) => l.key)).toEqual(["primeiro", "antes", "durante", "depois", "email_marketing"]);
    expect(BOARD_LAYERS.map((l) => l.title)).toEqual(["Primeiro atendimento", "Antes do atendimento", "Durante a conversa", "Relacionamento", "E-mail Marketing"]);
    for (const l of BOARD_LAYERS) expect(l).not.toHaveProperty("n"); // sem numeração 01, 02...
  });
  it("as máquinas de sistema ficam nas camadas 01 a 03; e-mail marketing e primeiro atendimento não viram camada do banco", () => {
    for (const k of BOARD_ORDER) expect(["antes", "durante", "depois"]).toContain(AUTOMATION_INFO[k].layer);
    expect(MACHINE_LAYERS as readonly string[]).not.toContain("email_marketing");
    expect(MACHINE_LAYERS as readonly string[]).not.toContain("primeiro"); // só o cartão do cadastro do e-mail mora nela; máquina por evento não a escolhe // máquina por evento não escolhe essa camada
    // camadas antigas do banco (relacionamento, integracoes) não têm coluna: o quadro as mostra em "depois"
    for (const l of MACHINE_LAYERS) expect(BOARD_LAYERS.some((b) => b.key === l) || ["relacionamento", "integracoes"].includes(l)).toBe(true);
  });
});

describe("Modelos de E-mail Marketing", () => {
  it("têm chave única, filtros descritíveis, agenda válida e intervalo dentro do limite do banco", () => {
    expect(EMAIL_MACHINE_MODELS.length).toBeGreaterThanOrEqual(1);
    expect(new Set(EMAIL_MACHINE_MODELS.map((m) => m.key)).size).toBe(EMAIL_MACHINE_MODELS.length);
    for (const m of EMAIL_MACHINE_MODELS) {
      expect(m.name.length).toBeGreaterThan(0);
      expect(m.name.length).toBeLessThanOrEqual(80);
      expect(Object.keys(m.filters).length).toBeGreaterThan(0);
      expect(describeFilters(m.filters)).not.toBe("Todos os contatos");
      expect(isSchedule(m.schedule)).toBe(true);
      expect(m.min_interval_days).toBeGreaterThanOrEqual(1);
      expect(m.min_interval_days).toBeLessThanOrEqual(365);
    }
  });
  it("um modelo nunca envia nada sozinho: é só preenchimento (sem modo 'agora')", () => {
    for (const m of EMAIL_MACHINE_MODELS) expect(m.schedule.mode).toBe("recorrente");
  });
  it("(sanidade) o template padrão continua válido", () => {
    expect(validateTemplate({ name: "x", subject: "s", body: "b", button_label: "", button_url: "" }).ok).toBe(true);
  });
});

describe("Detecção de falta não tem card no quadro", () => {
  const page = readFileSync(join(process.cwd(), "src/app/c/[slug]/maquinas/page.tsx"), "utf8");
  it("fora da ordem do quadro: não aparece como card nem entra na conta de máquinas ligadas", () => {
    expect(BOARD_ORDER as readonly string[]).not.toContain("falta_deteccao");
    expect(BOARD_ORDER).toEqual(["confirmacao", "lembrete", "encerramento", "lead_sem_agendamento", "nps", "cobranca_evo", "ativos_sem_passagem"]);
    expect(page).not.toContain("falta_deteccao");
    expect(page).not.toContain("sempre ligada");
    expect(page).toContain("systemShown: BOARD_ORDER.filter(visibleKind).length"); // o total de máquinas não conta a detecção, nem as da Agenda (M6), nem a cobrança do EVO de quem não tem o conector
    expect(page).toContain("customsShown: liveCustoms.length");
    expect(page).toContain("emailsShown: liveEmails.length");
    expect(page).toContain("(!BOARD_OPTIONAL.has(k) || byKind.has(k)) && !(agendaOff && machineNeedsAgenda({ kind: k }))");
  });
  it("todo card que sobra é de uma máquina que o usuário pode ligar e desligar (interruptor)", () => {
    expect(page).toContain('toggle: "system"');
    expect(page).not.toMatch(/toggle: always/);
  });
  it("a regra de sistema continua: a máquina existe, segue travada contra desligar e a descrição dela é mantida", () => {
    expect(AUTOMATION_INFO.falta_deteccao.name).toBe("Detecção de falta");
    expect(AUTOMATION_INFO.falta_deteccao.editable).toBe(false);
    expect(LOCKED_KIND).toBe("falta_deteccao");
    expect(automationToggleError("falta_deteccao")).toMatch(/sempre ativa e não pode ser desligada/);
    expect(automationToggleError("confirmacao")).toBeNull();
  });
});

describe("Cobrança recusada (EVO) no quadro (G1, G2)", () => {
  const page = readFileSync(join(process.cwd(), "src/app/c/[slug]/maquinas/page.tsx"), "utf8");
  it("só aparece em empresa que tem a máquina (com conector EVO); sem ela, nem o cartão 'ainda não criada'", () => {
    expect(BOARD_OPTIONAL.has("cobranca_evo")).toBe(true);
    expect(page).toContain("(!BOARD_OPTIONAL.has(k) || byKind.has(k))");
    expect(page).toContain("if (!visibleKind(kind)) return null;");
  });
  it("fica em Relacionamento, não tem mensagem para editar e diz que não envia sozinha", () => {
    const info = AUTOMATION_INFO.cobranca_evo;
    expect(info).toMatchObject({ layer: "depois", name: "Cobrança recusada (EVO)", editable: false, variables: [] });
    expect(info.channel).toMatch(/Não envia sozinha/);
    expect(automationToggleError("cobranca_evo")).toBeNull();
  });
});
