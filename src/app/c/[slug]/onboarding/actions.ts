"use server";

import { revalidatePath } from "next/cache";
import { chat } from "@/lib/ai";
import type { GrantInput } from "@/lib/onboarding-auth";
import * as svc from "@/lib/onboarding-service";
import type { DecisionInput } from "@/lib/onboarding-sessions-data";
import { aiRuntime } from "@/lib/reply-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Onboarding Inteligente (F1): casca fina das ações. Toda regra (quem pode, o que bloqueia, o que muda no Cérebro) está em src/lib/onboarding-service.ts e na camada de dados, que
// conferem no banco a cada chamada. Aqui só se resolve quem está logado e qual é a empresa (pela sessão do usuário, então a RLS já limita ao que ele alcança).
// Nenhum menu ou link leva a esta tela ainda: ela só passa a existir para o usuário depois da migration 20261214000015 e da autorização expressa do dono do produto.

type Failure = { ok: false; error: string };
async function ctxFor(slug: string): Promise<svc.Ctx | Failure> {
  const user = await createClient();
  const { data: auth } = await user.auth.getUser();
  if (!auth.user) return { ok: false, error: "Entre na sua conta para continuar." };
  const { data: client } = await user.from("clients").select("id, slug, name, segment").eq("slug", String(slug ?? "").slice(0, 80)).maybeSingle();
  if (!client) return { ok: false, error: "Empresa não encontrada ou sem acesso." };
  return { admin: createAdminClient(), user: user as never, userId: auth.user.id, client };
}
const refresh = (slug: string) => revalidatePath(`/c/${slug}/onboarding`);
async function run<T extends { ok: boolean }>(slug: string, f: (ctx: svc.Ctx) => Promise<T>): Promise<T | Failure> {
  const ctx = await ctxFor(slug);
  if ("ok" in ctx) return ctx;
  const r = await f(ctx);
  if (r.ok) refresh(slug);
  return r;
}

export async function onboardingView(slug: string): Promise<svc.View | Failure> {
  const ctx = await ctxFor(slug);
  return "ok" in ctx ? ctx : svc.getView(ctx);
}
export async function startOnboarding(slug: string) { return run(slug, svc.start); }
export async function acknowledgeOnboardingNotice(slug: string) { return run(slug, svc.acknowledge); }
export async function answerOnboarding(slug: string, input: svc.AnswerInput) { return run(slug, (ctx) => svc.answer(ctx, input)); }
export async function grantOnboardingAuthorization(slug: string, input: GrantInput) { return run(slug, (ctx) => svc.grant(ctx, input)); }
export async function revokeOnboardingAuthorization(slug: string, grantId: string) { return run(slug, (ctx) => svc.revoke(ctx, String(grantId ?? "").slice(0, 80))); }
export async function decideOnboardingItem(slug: string, itemId: string, input: DecisionInput) { return run(slug, (ctx) => svc.decide(ctx, String(itemId ?? "").slice(0, 20), input)); }
export async function applyOnboarding(slug: string) { return run(slug, svc.applyAll); }
export async function generateOnboardingProposal(slug: string) {
  return run(slug, (ctx) => svc.generate(ctx, { chat: (i) => chat(i as never), runtime: async (id) => { const r = await aiRuntime(id); return { chain: r.chain, underBudget: r.underBudget }; } }));
}
