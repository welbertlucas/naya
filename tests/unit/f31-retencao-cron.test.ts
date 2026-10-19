// F31: retenção de 7 dias do histórico do pg_cron (supabase/migrations/20261213000004_limpeza_historico_cron.sql).
// Guardas estáticas: a migration agenda UM job, só apaga de cron.job_run_details, não mexe nos outros jobs, tolera a ausência do pg_cron (PGlite)
// e documenta a reversão. O efeito sobre linhas reais é provado em tests/integration/retencao-cron.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "supabase/migrations");
const FILE = "20261213000004_limpeza_historico_cron.sql";
const JOB = "limpeza-historico-cron";
const raw = readFileSync(join(DIR, FILE), "utf8");
const code = raw.replace(/^\s*--.*$/gm, ""); // sem comentários de linha inteira
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const COMMAND = "delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days';";
const schedule = code.match(/cron\.schedule\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*\$job\$([\s\S]*?)\$job\$\s*\)/);

describe("F31: migration de retenção do histórico do pg_cron", () => {
  it("o número da migration é único (dois arquivos com o mesmo número quebram o CI do Supabase)", () => {
    expect(readdirSync(DIR).filter((n) => n.startsWith("20261213000004_"))).toEqual([FILE]);
  });

  it("agenda um único job, com o nome, o horário (07:15 UTC) e o comando esperados", () => {
    expect(code.match(/cron\.schedule\(/g)).toHaveLength(1);
    expect(schedule).not.toBeNull();
    expect(schedule![1]).toBe(JOB);
    expect(schedule![2]).toBe("15 7 * * *");
    expect(norm(schedule![3])).toBe(COMMAND);
  });

  it("só apaga de cron.job_run_details: um único delete, sem truncate, drop, alter, insert, update nem create", () => {
    expect(code.match(/\bdelete\b/gi)).toHaveLength(1);
    expect(norm(code)).toContain(COMMAND);
    expect(code).not.toMatch(/\b(truncate|drop|alter|insert|update|create)\b/i);
  });

  it("não toca nos agendamentos (cron.job) nem em tabelas da Naya", () => {
    expect(code).not.toMatch(/cron\.job\b(?!_run_details)/);
    expect(code).not.toMatch(/cron\.(unschedule|alter_job)\s*\(/);
    expect(code).not.toMatch(/\b(public\.|automation_runs|worker_heartbeats|ai_usage|messages)\b/);
  });

  it("não usa segredo nem chamada HTTP (SQL puro)", () => {
    expect(code).not.toMatch(/net\.http_|vault\.|decrypted_secret|Authorization|Bearer/i);
  });

  it("tolera a ausência do pg_cron (PGlite dos testes locais), no mesmo padrão das outras migrações de agendador", () => {
    expect(code).toMatch(/exception\s+when\s+others\s+then\s+raise\s+notice/i);
  });

  it("o cabeçalho documenta a reversão e que as linhas apagadas não voltam", () => {
    expect(raw).toContain(`select cron.unschedule('${JOB}');`);
    expect(raw).toContain("NÃO voltam");
    expect(raw).toMatch(/Reversão/);
  });

  it("nenhuma outra migration usa o mesmo nome de job", () => {
    const others = readdirSync(DIR).filter((n) => n.endsWith(".sql") && n !== FILE);
    expect(others.filter((n) => readFileSync(join(DIR, n), "utf8").includes(JOB))).toEqual([]);
  });
});
