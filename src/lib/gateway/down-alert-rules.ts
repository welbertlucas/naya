// F47 (fatia 2): regras puras do aviso "WhatsApp por QR Code desconectado" (testadas sem banco). O envio fica em down-alert.ts.
export const DOWN_ALERT_AFTER_MIN = 10; // minutos fora do ar antes do aviso
export const DOWN_ALERT_LIMIT = 50; // instâncias por rodada

const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Hora em que caiu, no fuso da empresa (ex.: "07/12 às 14:32"). Fuso inválido cai no de São Paulo.
export function downSinceLabel(downSince: string, timezone: string): string {
  const fmt = (tz: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: tz, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(downSince));
  let parts: Intl.DateTimeFormatPart[];
  try { parts = fmt(timezone); } catch { parts = fmt("America/Sao_Paulo"); }
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${p("day")}/${p("month")} às ${p("hour")}:${p("minute")}`;
}

export const downAlertSubject = (clientName: string) => `WhatsApp desconectado: ${clientName}`;

export function channelsUrl(site: string, slug: string): string {
  return `${site.replace(/\/$/, "")}/c/${encodeURIComponent(slug)}/configuracoes/canais`;
}

export function renderDownAlertEmail(a: { clientName: string; channelName: string; since: string; url: string }): string {
  const link = a.url.startsWith("http") ? `<p style="margin:24px 0"><a href="${esc(a.url)}" style="background:#7c3aed;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Abrir Canais e reconectar</a></p>` : "";
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:560px">
<p>O WhatsApp por QR Code <b>${esc(a.channelName)}</b> da <b>${esc(a.clientName)}</b> está desconectado desde ${esc(a.since)}.</p>
<p>Enquanto ele estiver desconectado, a Naya não recebe nem responde as mensagens desse número.</p>
<p>Para voltar: abra Configurações &gt; Canais no painel da Naya, clique em conectar e leia o QR Code com o celular do número.</p>
${link}
<p style="color:#6b7280;font-size:13px">Você recebe este aviso porque a opção "Aviso de WhatsApp desconectado" está marcada para você em Configurações &gt; Usuários. Mandamos um aviso só por queda.</p>
</div>`;
}
