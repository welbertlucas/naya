// Respostas de Questionários nunca entram no Cérebro, no aprendizado, no assistente, no MCP, nas exportações nem em log.
// É uma trava por leitura do código: se alguém ligar uma dessas áreas às tabelas de questionário, este teste falha.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(process.cwd(), "src");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : []; });
}
const all = files(SRC).map((p) => ({ path: relative(SRC, p).replaceAll("\\", "/"), text: readFileSync(p, "utf8") }));

// Únicos lugares autorizados a tocar nas tabelas de questionário.
const ALLOWED = [/^lib\/questionnaire/, /^app\/c\/\[slug\]\/questionarios\//, /^app\/q\//, /^components\/questionnaire/, /^components\/contact-questionnaires/, /^app\/c\/\[slug\]\/contatos\/\[id\]\/page\.tsx$/];
const TABLES = /questionnaire_(answers|responses|acceptances|assignments|versions)|from\("questionnaires"\)/;

describe("Questionários ficam isolados do resto do sistema", () => {
  it("só os arquivos do módulo leem ou gravam nas tabelas de questionário", () => {
    const intruders = all.filter((f) => TABLES.test(f.text) && !ALLOWED.some((re) => re.test(f.path))).map((f) => f.path);
    expect(intruders).toEqual([]);
  });
  it("Cérebro, aprendizado, memória, assistente, IA, MCP, canais e exportações não mencionam o módulo Questionários", () => {
    // (o "questionário" do Cérebro, hoje chamado Dados do negócio, é outra coisa e tem outro nome no código: questionario, singular)
    const AI = [/^lib\/(brain|reply|learning|memory|assistant|ai|core|translate|speech|mcp|lead|booking-chat|confirmacao|reschedule|nps-reply|mensagem-ia|campaign|report)/, /^app\/api\//, /^app\/c\/\[slug\]\/cerebro\//, /^app\/c\/\[slug\]\/exportar\//, /^lib\/channels\//, /^app\/c\/\[slug\]\/assistant-actions/];
    const hits = all.filter((f) => AI.some((re) => re.test(f.path)) && /questionnaire|questionarios\b/i.test(f.text)).map((f) => f.path);
    expect(hits).toEqual([]);
  });
  it("o código do módulo não escreve respostas em log", () => {
    const mine = all.filter((f) => ALLOWED.slice(0, 5).some((re) => re.test(f.path)));
    expect(mine.length).toBeGreaterThan(5);
    const logging = mine.filter((f) => /console\.(log|info|warn|error|debug)|logger\./.test(f.text)).map((f) => f.path);
    expect(logging).toEqual([]);
  });
  it("a IA não recebe contexto do módulo: nada do módulo importa chat/IA", () => {
    const mine = all.filter((f) => ALLOWED.slice(0, 5).some((re) => re.test(f.path)));
    const usesAi = mine.filter((f) => /from "@\/lib\/(ai|ai-prompt|assistant|assistant-ai|reply|brain|learning)[a-z-]*"/.test(f.text)).map((f) => f.path);
    expect(usesAi).toEqual([]);
  });
});
