// Cadastro do e-mail do contato (antes "Pedido de e-mail"; cartão em Máquinas, camada "Primeiro atendimento"): três situações a partir das duas opções que já existem em client_settings
// (lead_email_enabled e lead_email_required). Sem dependência de servidor, para a tela, as ações e os testes.
//   off    — não pede o e-mail.
//   inicio — pede logo no início da conversa, só de quem ainda não tem e-mail (o padrão).
//   depois — não pede no início: só aparece quando o cliente quer agendar ou falar com a equipe, e trava só esses dois.
export type EmailRequestMode = "off" | "inicio" | "depois";
export const EMAIL_REQUEST_MODES: { key: EmailRequestMode; label: string; hint: string }[] = [
  { key: "inicio", label: "Logo no início da conversa", hint: "A Naya chama o contato pelo nome e pede o e-mail na mesma mensagem. Só de quem ainda não tem e-mail." },
  { key: "depois", label: "Só na hora de agendar ou chamar a equipe", hint: "Não pede no início. Quando o cliente quer agendar ou falar com a equipe, o e-mail passa a ser exigido." },
  { key: "off", label: "Não pedir", hint: "A Naya não pergunta o e-mail." },
];

export type LeadEmailRow = { lead_email_enabled?: boolean | null; lead_email_required?: boolean | null } | null | undefined;

// Sem a configuração gravada, vale o padrão da Naya: ligado, logo no início.
export function emailRequestMode(row: LeadEmailRow): EmailRequestMode {
  const enabled = row?.lead_email_enabled ?? true, required = row?.lead_email_required ?? false;
  return !enabled ? "off" : required ? "depois" : "inicio";
}

export const isEmailRequestMode = (v: unknown): v is EmailRequestMode => v === "off" || v === "inicio" || v === "depois";

// O que gravar para cada situação. "off" só desliga: guarda o "depois" que já existia, para religar do jeito que estava.
export function emailRequestFlags(mode: EmailRequestMode): { lead_email_enabled: boolean; lead_email_required?: boolean } {
  if (mode === "off") return { lead_email_enabled: false };
  return { lead_email_enabled: true, lead_email_required: mode === "depois" };
}

// Ligar pelo interruptor do quadro: volta ao modo que a empresa tinha antes de desligar (o padrão é "inicio").
export const modeOnToggle = (on: boolean, current: LeadEmailRow): EmailRequestMode => (on ? ((current?.lead_email_required ?? false) ? "depois" : "inicio") : "off");
