// M1 (docs/DESENHO_RADAR_CAMPANHAS.md): Campanhas ganha o canal e-mail (usa o motor do E-mail Marketing); Máquinas deixa de criar máquinas de envio único.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { campaignMachineName, campaignSchedule } from "@/lib/campaign-email-rules";
import { EMAIL_LIMITS } from "@/lib/email-marketing-rules";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const ID = "123e4567-e89b-12d3-a456-426614174000";
const actions = src("src/app/c/[slug]/campanhas/criador/actions.ts");

describe("regras da campanha de e-mail", () => {
  it("o nome da máquina cabe no limite, é único por campanha (id) e nunca fica vazio", () => {
    const n = campaignMachineName("Dia das Mães", ID);
    expect(n).toBe("Campanha: Dia das Mães · 123e4567");
    expect(campaignMachineName("x".repeat(300), ID).length).toBeLessThanOrEqual(EMAIL_LIMITS.maxName);
    expect(campaignMachineName("x".repeat(300), ID).endsWith(" · 123e4567")).toBe(true);
    expect(campaignMachineName("   ", ID)).toBe("Campanha: sem nome · 123e4567");
    expect(campaignMachineName("A", ID)).not.toBe(campaignMachineName("A", "999e4567-e89b-12d3-a456-426614174000"));
  });
  it("a campanha roda agora ou numa data; nunca é recorrente", () => {
    expect(campaignSchedule(null)).toEqual({ mode: "agora" });
    expect(campaignSchedule("2026-11-10T12:00:00.000Z")).toEqual({ mode: "agendado", at: "2026-11-10T12:00:00.000Z" });
  });
});

describe("criador de campanhas com o canal e-mail", () => {
  it("a lista de campanhas deixa escolher WhatsApp ou E-mail; a ação grava só um dos dois", () => {
    expect(src("src/app/c/[slug]/campanhas/criador/page.tsx")).toContain('name="channel" value="email"');
    expect(actions).toContain('str(form, "channel", 10) === "email" ? "email" : "whatsapp"');
  });
  it("o passo 1 da campanha de e-mail escolhe o template (da empresa, ativo, só variáveis de contato) e não há passo de arte", () => {
    const fn = actions.slice(actions.indexOf("export async function saveEmailTemplate"), actions.indexOf("// Passo 1: a mensagem"));
    expect(fn).toContain('camp?.channel !== "email"');
    expect(fn).toContain('.eq("id", str(form, "template_id", 40)).eq("client_id", client.id)');
    expect(fn).toContain("!t.active || t.archived_at");
    expect(fn).toContain("marketingVarsProblem(");
    const page = src("src/app/c/[slug]/campanhas/criador/[id]/page.tsx");
    expect(page).toContain('[[1, "Template do e-mail"], [3, "Para quem"], [4, "Disparo"]]');
    expect(page).toContain("isEmail && asked === 2 ? 3 : asked");
  });
  it("o disparo por e-mail confere o serviço, o remetente, o template e o público antes de criar a máquina, e nunca dispara duas vezes", () => {
    const fn = actions.slice(actions.indexOf("async function dispatchEmailCampaign"), actions.indexOf("// Cancela o que ainda não saiu."));
    for (const piece of ["emailServiceProblem()", "senderProblem(await getSender(admin, client.id)", "marketingVarsProblem(", "previewAudience(admin, client.id, campaign.audience)", "preview.estimate.willSend < 1", 'admin.from("automations").select("id").eq("campaign_id", id)']) expect(fn, piece).toContain(piece);
    expect(fn).toContain('kind: "email_marketing"');
    expect(fn).toContain("campaign_id: id");
    expect(fn).toContain("min_interval_days: 1");
    expect(fn).toContain("active: true");
    expect(fn).toContain("if (!sendAfter) after(() => startDueExecutions(machine.id));");
    expect(fn).toContain('eq("client_id", client.id)'); // tudo dentro da empresa conferida
    // o formulário só traz o id da campanha e quando enviar: a máquina nasce da campanha e da empresa conferidas
    expect(fn).not.toContain("form.get");
  });
  it("o disparo de WhatsApp continua igual e só o e-mail desvia", () => {
    const fn = actions.slice(actions.indexOf("export async function dispatchCampaign"), actions.indexOf("async function dispatchEmailCampaign"));
    expect(fn).toContain("if (isEmail) return dispatchEmailCampaign(");
    expect(fn).toContain('kind: "mensagem_ia"');
  });
  it("cancelar desliga a máquina da campanha e retira da fila os e-mails que ainda não saíram", () => {
    const fn = actions.slice(actions.indexOf("export async function cancelCampaign"), actions.indexOf("export async function deleteCampaign"));
    expect(fn).toContain('.eq("campaign_id", id).eq("client_id", client.id)');
    expect(fn).toContain("active: false, next_run_at: null");
    expect(fn).toContain('update({ status: "cancelado" })');
    expect(fn).toContain('.eq("status", "agendado")');
  });
  it("duplicar leva o canal e o template", () => {
    expect(actions).toContain('"name, objective, channel, message, art_id, audience, email_template_id"');
  });
});

describe("Máquinas: envio único passa para Campanhas", () => {
  const maq = src("src/app/c/[slug]/maquinas/email-marketing/actions.ts");
  it("máquina nova só pode ser recorrente; a que já era de envio único continua editável como é", () => {
    expect(maq).toContain('schedule.value.mode !== "recorrente" && !wasOneOff');
    expect(maq).toContain("crie uma campanha de e-mail em Marketing Digital › Campanhas");
    expect(maq).toContain('isSchedule(current.schedule) && current.schedule.mode !== "recorrente"');
    const form = src("src/components/email-machine-form.tsx");
    expect(form).toContain('const oneOff = !!value.id && s.mode !== "recorrente"');
    expect(form).toContain('<input type="hidden" name="mode" value="recorrente" />');
    expect(form).toContain("/campanhas/criador");
  });
  it("o quadro de Máquinas não mostra as máquinas que as campanhas criam", () => {
    expect(src("src/app/c/[slug]/maquinas/page.tsx")).toContain('.eq("kind", "email_marketing").is("campaign_id", null)');
  });
});

describe("migration", () => {
  const up = src("supabase/migrations/20261214000023_campanha_email.sql");
  it("campanhas ganham o template de e-mail e só aceitam os canais whatsapp e email; máquinas ganham campaign_id só para e-mail marketing", () => {
    expect(up).toContain("add column email_template_id uuid references public.email_templates (id)");
    expect(up).toContain("check (channel in ('whatsapp', 'email'))");
    expect(up).toContain("add column campaign_id uuid references public.campaigns (id) on delete cascade");
    expect(up).toContain("check (campaign_id is null or kind = 'email_marketing')");
    expect(up).toContain("select public.add_tenant_keys();");
  });
  it("o limite de 20 máquinas de e-mail ligadas não conta as de campanha", () => {
    expect(up).toContain("and new.campaign_id is null then");
    expect(up).toContain("and campaign_id is null and id <> new.id");
  });
});
