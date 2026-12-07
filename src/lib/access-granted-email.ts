// F65: e-mail para quem já tem login na Naya e acabou de ganhar acesso a mais uma empresa (o convite não manda o e-mail de criar senha nesse caso).
const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const accessGrantedSubject = (clientName: string) => `Você ganhou acesso à ${clientName} na Naya`;

export function accessGrantedEmail(a: { clientName: string; who: string; url: string }): string {
  const link = a.url.startsWith("http") ? `<p style="margin:24px 0"><a href="${esc(a.url)}" style="background:#7c3aed;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Entrar na Naya</a></p>` : "";
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:560px">
<p>${esc(a.who)} deu a você acesso à <b>${esc(a.clientName)}</b> na Naya.</p>
<p>Entre com o mesmo e-mail e senha que você já usa. A empresa nova aparece na sua lista de empresas.</p>
${link}
<p style="color:#6b7280;font-size:13px">Se você não esperava este acesso, pode ignorar este e-mail ou pedir para a pessoa remover.</p>
</div>`;
}
