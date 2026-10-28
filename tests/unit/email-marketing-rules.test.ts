// Regras puras do E-mail Marketing (C.2): templates, variáveis, filtros, elegibilidade, frequência, agenda, remetente e layout.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEMPLATE, EMAIL_LIMITS, buildMarketingEmail, dailyCapReached, emailIneligibleReason, estimateAudience, firstRunAt, formatFrom,
  audienceSummary, frequencyBlock, machineAudience, hasUnfilledVariable, isSchedule, marketingVarsProblem, localToUtc, nextRunAfter, parseAllowedDomains, renderEmailText, scheduleFromForm,
  senderAddressProblem, senderDomainAllowed, sharedDomains, unknownEmailVariables, validateSender, validateTemplate,
} from "@/lib/email-marketing-rules";

const form = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const T = { name: "Promo", subject: "Oi {primeiro_nome}", body: "Corpo {empresa}", button_label: "", button_url: "" };

describe("Template", () => {
  it("aceita um template válido e normaliza o botão vazio para nulo", () => {
    const r = validateTemplate(T);
    expect(r).toMatchObject({ ok: true, value: { name: "Promo", button_label: null, button_url: null } });
  });
  it("recusa variável que não existe (nunca sai {variável} crua)", () => {
    const r = validateTemplate({ ...T, body: "Seu horário é {xyz}" });
    expect(r.ok).toBe(false);
    expect(unknownEmailVariables("{xyz} e {nome} e {primeiro_nome} e {hora}")).toEqual(["xyz"]); // {hora} existe em máquinas de atendimento
    expect(marketingVarsProblem("{hora} {nome} {servico}")).toEqual(["hora", "servico"]); // mas não no E-mail Marketing
  });
  it("botão exige texto e endereço https juntos", () => {
    expect(validateTemplate({ ...T, button_label: "Agendar" }).ok).toBe(false);
    expect(validateTemplate({ ...T, button_label: "Agendar", button_url: "http://x.com" }).ok).toBe(false);
    expect(validateTemplate({ ...T, button_label: "Agendar", button_url: "javascript:alert(1)" }).ok).toBe(false);
    expect(validateTemplate({ ...T, button_label: "Agendar", button_url: "https://x.com/a" })).toMatchObject({ ok: true });
  });
  it("limites de assunto, corpo e assunto de uma linha só", () => {
    expect(validateTemplate({ ...T, subject: "x".repeat(EMAIL_LIMITS.maxSubject + 1) }).ok).toBe(false);
    expect(validateTemplate({ ...T, body: "x".repeat(EMAIL_LIMITS.maxBody + 1) }).ok).toBe(false);
    expect(validateTemplate({ ...T, subject: "linha 1\nBcc: a@b.com" }).ok).toBe(false);
    expect(validateTemplate({ ...T, name: "  " }).ok).toBe(false);
  });
  it("o template padrão da Naya é válido", () => {
    expect(validateTemplate({ ...DEFAULT_TEMPLATE, button_label: "", button_url: "" }).ok).toBe(true);
  });
  it("renderiza e detecta variável sem valor", () => {
    expect(renderEmailText("Oi {primeiro_nome}", { primeiro_nome: "Carla" })).toBe("Oi Carla");
    expect(hasUnfilledVariable(renderEmailText("Oi {primeiro_nome} {x}", { primeiro_nome: "Carla" }))).toBe(true);
    expect(hasUnfilledVariable("Oi Carla")).toBe(false);
  });
});

describe("Público da máquina (M2)", () => {
  it("público do Radar passa como está; máquina antiga (condições soltas) vira 'novo' e segue valendo; vazio = todos os contatos", () => {
    expect(machineAudience({ type: "lista", list: "sumiram" })).toEqual({ type: "lista", list: "sumiram" });
    expect(machineAudience({ type: "etiquetas", tags: ["vip"] })).toEqual({ type: "etiquetas", tags: ["vip"] });
    expect(machineAudience({ days_since_attendance_gte: 60, created_within_days: 7 })).toEqual({ type: "novo", conditions: { days_since_attendance_gte: 60, created_within_days: 7 } });
    expect(machineAudience({})).toEqual({ type: "novo", conditions: {} });
    expect(machineAudience(null)).toEqual({ type: "novo", conditions: {} });
  });
  it("o resumo do quadro descreve cada tipo de público, inclusive o antigo com cadastro recente", () => {
    expect(audienceSummary({ type: "todos" })).toBe("Todos os contatos");
    expect(audienceSummary({ type: "lista", list: "sumiram" })).toBe("lista pronta do Radar");
    expect(audienceSummary({ type: "filtro", filter_id: "x" })).toBe("filtro salvo no Radar");
    expect(audienceSummary({ type: "etiquetas", tags: ["vip", "novo"] })).toBe("etiqueta: vip, novo");
    expect(audienceSummary({ created_within_days: 7 })).toBe("cadastrados nos últimos 7 dias");
    expect(audienceSummary({})).toBe("Todos os contatos");
  });
});

describe("Elegibilidade e estimativa", () => {
  const ok = { email: "a@b.com", opted_out_at: null, email_opted_out_at: null };
  it("descadastrado do e-mail, 'sair' do chat, sem e-mail e e-mail inválido nunca recebem", () => {
    expect(emailIneligibleReason(ok)).toBeNull();
    expect(emailIneligibleReason({ ...ok, email_opted_out_at: "2026-01-01" })).toMatch(/descadastrado/i);
    expect(emailIneligibleReason({ ...ok, opted_out_at: "2026-01-01" })).toMatch(/sair/);
    expect(emailIneligibleReason({ ...ok, email: null })).toMatch(/sem e-mail/i);
    expect(emailIneligibleReason({ ...ok, email: "  " })).toMatch(/sem e-mail/i);
    expect(emailIneligibleReason({ ...ok, email: "isso-nao-e-email" })).toMatch(/inválido/i);
  });
  it("estimativa: encontrados, com e-mail válido, inelegíveis e quantos serão enviados", () => {
    const list = [ok, { ...ok, email: null }, { ...ok, email_opted_out_at: "2026-01-01" }, { ...ok, email: "b@c.com" }];
    expect(estimateAudience(list, 4)).toEqual({ found: 4, withEmail: 3, ineligible: 2, willSend: 2, truncated: false });
    expect(estimateAudience(list, 9000).truncated).toBe(true);
  });
});

describe("Frequência e teto", () => {
  const now = new Date("2026-10-10T12:00:00Z");
  it("mesma máquina respeita o intervalo; qualquer marketing respeita o intervalo mínimo da empresa", () => {
    expect(frequencyBlock({ lastSentSameMachine: null, minIntervalDays: 30, lastSentAnyMarketing: null, now })).toBeNull();
    expect(frequencyBlock({ lastSentSameMachine: "2026-09-25T12:00:00Z", minIntervalDays: 30, lastSentAnyMarketing: null, now })).toMatch(/30 dias/);
    expect(frequencyBlock({ lastSentSameMachine: "2026-08-01T12:00:00Z", minIntervalDays: 30, lastSentAnyMarketing: null, now })).toBeNull();
    expect(frequencyBlock({ lastSentSameMachine: null, minIntervalDays: 30, lastSentAnyMarketing: "2026-10-09T12:00:00Z", now })).toMatch(/outro e-mail/);
  });
  it("teto diário da empresa", () => {
    expect(dailyCapReached(EMAIL_LIMITS.dailyPerCompany - 1)).toBe(false);
    expect(dailyCapReached(EMAIL_LIMITS.dailyPerCompany)).toBe(true);
  });
});

describe("Agenda", () => {
  const tz = "America/Sao_Paulo";
  const now = new Date("2026-10-10T15:00:00Z"); // 12:00 em São Paulo
  it("valida o formato", () => {
    expect(isSchedule({ mode: "agora" })).toBe(true);
    expect(isSchedule({ mode: "recorrente", every_days: 7, time: "09:00" })).toBe(true);
    expect(isSchedule({ mode: "recorrente", every_days: 0, time: "09:00" })).toBe(false);
    expect(isSchedule({ mode: "recorrente", every_days: 7, time: "25:00" })).toBe(false);
    expect(isSchedule({ mode: "agendado", at: "lixo" })).toBe(false);
    expect(isSchedule({ mode: "outro" })).toBe(false);
  });
  it("converte a data/hora do fuso da empresa para UTC", () => {
    expect(localToUtc("2026-11-03", "09:30", tz).toISOString()).toBe("2026-11-03T12:30:00.000Z");
  });
  it("lê o formulário de cada modo", () => {
    expect(scheduleFromForm(form({ mode: "agora" }), tz)).toMatchObject({ ok: true, value: { mode: "agora" } });
    expect(scheduleFromForm(form({ mode: "agendado", at_date: "2026-11-03", at_time: "09:30" }), tz)).toMatchObject({ ok: true, value: { mode: "agendado", at: "2026-11-03T12:30:00.000Z" } });
    expect(scheduleFromForm(form({ mode: "agendado", at_date: "", at_time: "" }), tz).ok).toBe(false);
    expect(scheduleFromForm(form({ mode: "recorrente", every_days: "14", every_time: "08:00", min_interval_days: "20" }), tz)).toMatchObject({ ok: true, value: { mode: "recorrente", every_days: 14, time: "08:00" }, minInterval: 20 });
    expect(scheduleFromForm(form({ mode: "recorrente", every_days: "0", every_time: "08:00" }), tz).ok).toBe(false);
    expect(scheduleFromForm(form({ mode: "x" }), tz).ok).toBe(false);
  });
  it("primeira rodada ao ligar", () => {
    expect(firstRunAt({ mode: "agora" }, now, tz)?.toISOString()).toBe(now.toISOString());
    expect(firstRunAt({ mode: "agendado", at: "2026-10-11T12:00:00.000Z" }, now, tz)?.toISOString()).toBe("2026-10-11T12:00:00.000Z");
    expect(firstRunAt({ mode: "agendado", at: "2026-10-01T12:00:00.000Z" }, now, tz)).toBeNull(); // data já passou
    expect(firstRunAt({ mode: "recorrente", every_days: 7, time: "15:00" }, now, tz)?.toISOString()).toBe("2026-10-10T18:00:00.000Z"); // hoje 15h em SP
    expect(firstRunAt({ mode: "recorrente", every_days: 7, time: "09:00" }, now, tz)?.toISOString()).toBe("2026-10-11T12:00:00.000Z"); // 09h de hoje já passou: amanhã
  });
  it("só a recorrente tem próxima rodada, N dias depois no mesmo horário", () => {
    expect(nextRunAfter({ mode: "agora" }, now, tz)).toBeNull();
    expect(nextRunAfter({ mode: "agendado", at: now.toISOString() }, now, tz)).toBeNull();
    expect(nextRunAfter({ mode: "recorrente", every_days: 7, time: "09:00" }, new Date("2026-10-11T12:00:00Z"), tz)?.toISOString()).toBe("2026-10-18T12:00:00.000Z");
  });
});

describe("Remetente", () => {
  const allowed = parseAllowedDomains(" Naya.com.br, @mail.exemplo.com ,");
  // naya.com.br é compartilhado (endereço = slug); mail.exemplo.com é domínio próprio (endereço livre).
  const policy = { allowed, shared: sharedDomains(allowed, parseAllowedDomains("naya.com.br")) };
  it("lê a lista de domínios autorizados", () => expect(allowed).toEqual(["naya.com.br", "mail.exemplo.com"]));
  it("só aceita domínio exatamente igual a um verificado", () => {
    expect(senderDomainAllowed("a@naya.com.br", allowed)).toBe(true);
    expect(senderDomainAllowed("a@evil-naya.com.br", allowed)).toBe(false);
    expect(senderDomainAllowed("a@sub.naya.com.br", allowed)).toBe(false);
  });
  it("sem EMAIL_SHARED_DOMAIN, todo domínio autorizado é compartilhado (lado seguro); o compartilhado precisa estar na lista", () => {
    expect(sharedDomains(allowed, [])).toEqual(allowed);
    expect(sharedDomains(allowed, ["naya.com.br", "fora.com"])).toEqual(["naya.com.br"]);
  });
  it("domínio compartilhado: o endereço é sempre <slug>@domínio (nunca o de outra empresa)", () => {
    expect(senderAddressProblem("studio-x@naya.com.br", "studio-x", policy)).toBeNull();
    expect(senderAddressProblem("STUDIO-X@naya.com.br", "studio-x", policy)).toBeNull();
    expect(senderAddressProblem("outra-empresa@naya.com.br", "studio-x", policy)).toMatch(/studio-x@naya\.com\.br/);
    expect(senderAddressProblem("contato@naya.com.br", "studio-x", policy)).toMatch(/domínio compartilhado/);
    expect(senderAddressProblem("studio-x2@naya.com.br", "studio-x", policy)).not.toBeNull();
  });
  it("domínio próprio verificado: endereço livre; domínio fora da lista nunca", () => {
    expect(senderAddressProblem("qualquer.coisa@mail.exemplo.com", "studio-x", policy)).toBeNull();
    expect(senderAddressProblem("studio-x@gmail.com", "studio-x", policy)).toMatch(/não está autorizado/);
    expect(senderAddressProblem("a@naya.com.br", "a", { allowed: [], shared: [] })).toMatch(/ainda não foi liberado/);
  });
  it("valida nome, From e Reply-To", () => {
    const ok = validateSender({ from_name: "Studio X", from_address: "Studio-X@Naya.com.br", reply_to: "dona@studiox.com.br" }, policy, "studio-x");
    expect(ok).toMatchObject({ ok: true, value: { from_address: "studio-x@naya.com.br", reply_to: "dona@studiox.com.br" } });
    expect(validateSender({ from_name: "X", from_address: "contato@mail.exemplo.com", reply_to: "" }, policy, "studio-x").ok).toBe(true); // domínio próprio
    expect(validateSender({ from_name: "X", from_address: "outra@naya.com.br", reply_to: "" }, policy, "studio-x")).toMatchObject({ ok: false });
    expect(validateSender({ from_name: "", from_address: "studio-x@naya.com.br", reply_to: "" }, policy, "studio-x").ok).toBe(false);
    expect(validateSender({ from_name: "X", from_address: "a@gmail.com", reply_to: "" }, policy, "studio-x")).toMatchObject({ ok: false });
    expect(validateSender({ from_name: "X", from_address: "studio-x@naya.com.br", reply_to: "ruim" }, policy, "studio-x").ok).toBe(false);
    expect(validateSender({ from_name: "X", from_address: "studio-x@naya.com.br", reply_to: "" }, { allowed: [], shared: [] }, "studio-x").ok).toBe(false);
  });
  it("o nome de exibição não quebra o cabeçalho From", () => {
    expect(formatFrom('Studio "X"\r\nBcc: a@b.com', "a@naya.com.br")).not.toMatch(/[\r\n]/);
    expect(formatFrom("Studio X", "a@naya.com.br")).toBe("Studio X <a@naya.com.br>");
  });
});

describe("Layout do e-mail", () => {
  const base = { companyName: "Studio <X>", body: "Olá!\n\nLinha 2\ncontinua", unsubscribeUrl: "https://naya.test/sair-email/abc?t=1" };
  it("escapa HTML, inclui o descadastro e usa a cor da marca", () => {
    const { html, text } = buildMarketingEmail({ ...base, primary: "#112233", body: "<script>alert(1)</script>" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("Studio &lt;X&gt;");
    expect(html).toContain("#112233");
    expect(html).toContain("https://naya.test/sair-email/abc?t=1");
    expect(text).toContain("Deixar de receber");
  });
  it("cor inválida cai no padrão; botão só com https", () => {
    expect(buildMarketingEmail({ ...base, primary: "red" }).html).toContain("#6B46E5");
    expect(buildMarketingEmail({ ...base, buttonLabel: "Ir", buttonUrl: "https://x.com/y" }).html).toContain('href="https://x.com/y"');
    expect(buildMarketingEmail({ ...base, buttonLabel: "Ir", buttonUrl: "javascript:alert(1)" }).html).not.toContain("javascript:");
  });
  it("parágrafos viram <p> e quebra simples vira <br>", () => {
    const { html } = buildMarketingEmail(base);
    expect(html.match(/<p /g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain("Linha 2<br>continua");
  });
});
