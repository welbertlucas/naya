import { describe, expect, it } from "vitest";
import { assertSafeBackend, checkBackend } from "@/lib/env-guard";

const REMOTE = "https://abcdefghij.supabase.co";
const base = { NODE_ENV: "production" };

describe("F18 trava de ambiente", () => {
  it("produção nunca é bloqueada", () => {
    expect(checkBackend({ ...base, VERCEL_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: REMOTE }).ok).toBe(true);
  });
  it("Preview com banco remoto é bloqueado", () => {
    const r = checkBackend({ ...base, VERCEL_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: REMOTE });
    expect(r.ok).toBe(false);
    expect(() => assertSafeBackend({ ...base, VERCEL_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: REMOTE })).toThrow(/F18/);
  });
  it("Development local sem VERCEL_ENV com banco remoto é bloqueado", () => {
    expect(checkBackend({ NODE_ENV: "development", NEXT_PUBLIC_SUPABASE_URL: REMOTE }).ok).toBe(false);
  });
  it("Supabase local passa", () => {
    for (const u of ["http://127.0.0.1:54321", "http://localhost:54321", "http://host.docker.internal:54321"])
      expect(checkBackend({ NODE_ENV: "development", NEXT_PUBLIC_SUPABASE_URL: u }).ok).toBe(true);
  });
  it("host remoto liberado explicitamente passa; outro continua bloqueado", () => {
    const env = { ...base, VERCEL_ENV: "preview", NAYA_NONPROD_SUPABASE_HOSTS: "Teste.supabase.co, outro.supabase.co" };
    expect(checkBackend({ ...env, NEXT_PUBLIC_SUPABASE_URL: "https://teste.supabase.co" }).ok).toBe(true);
    expect(checkBackend({ ...env, NEXT_PUBLIC_SUPABASE_URL: REMOTE }).ok).toBe(false);
  });
  it("URL ausente ou inválida fora da produção é bloqueada; em produção não", () => {
    expect(checkBackend({ ...base, VERCEL_ENV: "preview" }).ok).toBe(false);
    expect(checkBackend({ ...base, VERCEL_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: "nao-e-url" }).ok).toBe(false);
  });
  it("host parecido não engana (subdomínio/sufixo)", () => {
    expect(checkBackend({ ...base, VERCEL_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: "https://127.0.0.1.evil.com" }).ok).toBe(false);
  });
  it("testes e build não são bloqueados", () => {
    expect(checkBackend({ NODE_ENV: "test", NEXT_PUBLIC_SUPABASE_URL: REMOTE }).ok).toBe(true);
    expect(checkBackend({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build", NEXT_PUBLIC_SUPABASE_URL: REMOTE }).ok).toBe(true);
  });
  it("a mensagem de erro não vaza chaves", () => {
    const r = checkBackend({ ...base, VERCEL_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: REMOTE, SUPABASE_SECRET_KEY: "segredo123" });
    expect(JSON.stringify(r)).not.toContain("segredo123");
  });
});
