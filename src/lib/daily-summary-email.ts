import "server-only";
import type { dailySummary } from "@/lib/daily-summary";
import { formatInt, plural } from "@/lib/format";
import { TALK_REASON } from "@/lib/channels";

// HTML do e-mail do resumo diário: NÃO reaproveita o JSX de daily-summary-preview.tsx (ele usa classes/variáveis
// Tailwind do próprio painel, que clientes de e-mail como Gmail/Outlook não suportam) — mesmo conteúdo, estilos
// sempre inline, decisão de arquitetura tomada na implementação em vez de trazer uma biblioteca nova (react-email)
// só pra isto: o conteúdo é simples o bastante pra não justificar mais uma dependência agora.
type Content = Awaited<ReturnType<typeof dailySummary>>;

const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function dailySummarySubject(clientName: string, d: Content): string {
  return `Ontem no ${clientName}: ${formatInt(d.summary.conversations)} ${plural(d.summary.conversations, "conversa", "conversas")}${d.agenda !== false ? `, ${formatInt(d.summary.booked)} ${plural(d.summary.booked, "agendamento", "agendamentos")}` : `, ${formatInt(d.summary.new_contacts)} ${plural(d.summary.new_contacts, "contato novo", "contatos novos")}`}`;
}

export function renderDailySummaryEmail(clientName: string, slug: string, d: Content): string {
  const s = d.summary;
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const tile = (label: string, value: string) => `
    <td style="padding:12px 14px;background:#F3F0FF;border-radius:10px;" width="50%">
      <div style="font-size:12px;color:#6B46E5;font-family:Arial,Helvetica,sans-serif;">${esc(label)}</div>
      <div style="font-size:20px;font-weight:700;color:#111111;font-family:Arial,Helvetica,sans-serif;">${esc(value)}</div>
    </td>`;
  const aiRate = s.ai_only_rate === null ? "—" : `${Math.round(s.ai_only_rate * 100)}%`;
  const talkList = d.talk.length
    ? d.talk.map((t) => `<li style="margin:4px 0;">${esc(t.contact_name)}: ${esc(TALK_REASON[t.reason] ?? t.reason)} (${esc(t.detail)})</li>`).join("")
    : `<li style="color:#777777;">Ninguém na lista hoje.</li>`;

  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#111111;">
    <p style="font-size:20px;font-weight:700;">Bom dia! ☀️</p>
    <p style="color:#555555;">Veja como foi ontem no ${esc(clientName)}.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="8" style="border-collapse:separate;">
      ${d.agenda !== false
        ? `<tr>${tile("Conversas", formatInt(s.conversations))}${tile("Agendamentos", formatInt(s.booked))}</tr>
      <tr>${tile("Novos contatos", formatInt(s.new_contacts))}${tile("Resolvidas só pela IA", aiRate)}</tr>`
        : `<tr>${tile("Conversas", formatInt(s.conversations))}${tile("Novos contatos", formatInt(s.new_contacts))}</tr>
      <tr>${tile("Resolvidas só pela IA", aiRate)}</tr>`}
    </table>
    ${d.waiting.length ? `<p style="background:#6B46E5;color:#ffffff;padding:12px 16px;border-radius:10px;font-weight:600;">${d.waiting.length === 1 ? "1 pessoa espera" : `${d.waiting.length} pessoas esperam`} resposta sua.</p>` : ""}
    <p style="font-weight:700;margin-bottom:4px;">Com quem falar hoje</p>
    <ul style="padding-left:18px;font-size:14px;">${talkList}</ul>
    <p><a href="${esc(siteUrl)}/c/${esc(slug)}/conversas" style="display:inline-block;background:#6B46E5;color:#ffffff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:600;">Abrir a caixa de entrada</a></p>
    <p style="color:#999999;font-size:12px;border-top:1px solid #eeeeee;padding-top:12px;">Você recebe este e-mail porque configurou o resumo diário do ${esc(clientName)} no Naya.ia.</p>
  </div>`;
}
