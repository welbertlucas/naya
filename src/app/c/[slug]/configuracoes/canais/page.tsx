import { connectTelegram, connectWhatsApp, disableSiteChat, disconnectTelegram, disconnectWhatsApp, enableSiteChat, saveSiteChat } from "../actions";
import { CopyButton } from "@/components/copy-button";
import { ChannelBadge, Field, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import { whatsappVerifyToken } from "@/lib/channels/whatsapp";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

const HOW: Record<string, string> = {
  whatsapp: "API oficial da Meta. No começo, a equipe Naya faz a conexão com você na implantação.",
  instagram: "Conta profissional do Instagram, conectada direto (não precisa de página do Facebook).",
  site: "Um código que você cola no seu site. A Naya atende os visitantes na hora.",
  telegram: "Um bot do Telegram com o nome da sua empresa. Grátis e sem aprovação.",
  messenger: "Página do Facebook. Chega depois do Instagram.",
};

const TELEGRAM_STEPS = [
  "No Telegram (celular ou computador), procure por @BotFather (tem o selo azul de verificado) e abra a conversa.",
  "Envie /newbot.",
  "Ele pede o nome do bot: escreva o nome da empresa, por exemplo “Studio Exemplo”.",
  "Depois pede o usuário do bot: precisa terminar em “bot”, por exemplo studioexemplo_bot.",
  "O BotFather responde com um token (uma linha como 123456789:AAH…). Copie a linha inteira e cole aqui embaixo.",
  "Clique em Conectar e mande um “oi” para o seu bot no Telegram: a Naya responde.",
];

const WHATSAPP_STEPS = [
  "Em developers.facebook.com, abra o app da Meta → Conectar no WhatsApp → Etapa 1. Experimente (ou Configuração da API).",
  "Copie o Phone Number ID e o ID da conta do WhatsApp Business que aparecem ao lado do número.",
  "Em business.facebook.com → Configurações → Usuários do sistema, gere um token que nunca vence, com as permissões whatsapp_business_messaging e whatsapp_business_management.",
  "Cole os três aqui embaixo e clique em Conectar.",
];
const WEBHOOK_STEPS = [
  "No app da Meta: Conectar no WhatsApp → Configuração (ou Webhooks) → Editar.",
  "Em URL de callback, cole o endereço abaixo. Em Verificar token, cole a senha abaixo. Clique em Verificar e salvar.",
  "Na lista de campos do webhook, assine “messages”.",
  "Mande um “oi” do seu WhatsApp para o número: a Naya responde.",
];

export default async function ChannelSettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/canais">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const { data } = await (await createClient()).from("channels").select("id, kind, name, status, active, external_id, settings").eq("client_id", client.id).order("created_at");
  const byKind = new Map((data ?? []).map((c) => [c.kind, c]));
  // Telegram de verdade (bot conectado pelo token), e não o canal de exemplo.
  const tg = (data ?? []).filter((c) => c.kind === "telegram" && c.external_id?.startsWith("tg-")).at(-1) ?? null;
  const hidden = <input type="hidden" name="slug" value={slug} />;
  // Chat do site de verdade (e não o canal de exemplo).
  const web = (data ?? []).find((c) => c.kind === "site" && c.external_id?.startsWith("site-")) ?? null;
  // WhatsApp de verdade (Phone Number ID da Meta, só dígitos), e não o canal de exemplo.
  const wa = (data ?? []).filter((c) => c.kind === "whatsapp" && /^\d+$/.test(c.external_id ?? "")).at(-1) ?? null;
  const hookUrl = `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/api/webhooks/whatsapp`;
  const verifyToken = wa ? whatsappVerifyToken() : null;
  const appSecretReady = !!process.env.META_APP_SECRET;
  const webSettings = (web?.settings ?? {}) as { allowed_sites?: string[]; color?: string; title?: string | null; prechat?: boolean };
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const snippet = web ? `<script src="${site}/widget.js?c=${web.id}" async></script>` : "";

  return (
    <div className="flex flex-col gap-4">
      <Notice message={aviso} />
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {["whatsapp", "instagram", "site", "telegram", "messenger"].map((k) => {
          const c = k === "telegram" ? tg ?? byKind.get(k) : k === "site" ? web ?? byKind.get(k) : k === "whatsapp" ? wa ?? byKind.get(k) : byKind.get(k);
          const real = (k === "telegram" && tg) || (k === "site" && web) || (k === "whatsapp" && wa);
          return (
            <details key={k} open={c?.status !== "conectado"} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3.5">
              <summary className="flex cursor-pointer flex-wrap items-center gap-3">
                <span className="font-display text-base font-semibold">{CHANNEL_LABEL[k]}</span>
                <ChannelBadge kind={k} />
                {c ? <Pill tone={c.status === "conectado" ? "ok" : c.status === "erro" ? "bad" : "muted"}>{c.status === "conectado" ? (real ? "Conectado" : client.demo ? "Conectado (exemplo)" : "Conectado") : c.status === "erro" ? "Com erro" : "Desconectado"}</Pill> : <Pill>Não conectado</Pill>}
                {c && <span className="text-sm text-muted">{c.name}</span>}
              </summary>
              <p className="text-sm text-muted">{HOW[k]}</p>
              {k === "site" && (
                web?.status === "conectado" ? (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                      <span className="text-sm font-medium">Cole esta linha no seu site, antes de &lt;/body&gt;:</span>
                      <code className="break-all rounded-lg bg-ground px-3 py-2 font-mono text-xs">{snippet}</code>
                      <span className="flex flex-wrap gap-3"><CopyButton text={snippet} label="Copiar código" /><a href={`/chat/${web.id}`} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">Testar o chat</a></span>
                      <span className="text-xs text-muted">No Wix, WordPress ou Nuvemshop: procure “código personalizado” ou “inserir HTML” e cole a linha. A Naya aparece como um botão no canto da página.</span>
                    </div>
                    <form action={saveSiteChat} className="flex flex-col gap-2">
                      {hidden}<input type="hidden" name="id" value={web.id} />
                      <Field label="Sites autorizados (um por linha; outros sites não conseguem mostrar o seu chat)">
                        <textarea name="allowed_sites" rows={2} defaultValue={(webSettings.allowed_sites ?? []).join("\n")} placeholder={"meusite.com.br\nloja.meusite.com.br"} className={inputClass} />
                      </Field>
                      <div className="flex flex-wrap gap-2">
                        <Field label="Título da janela"><input name="title" maxLength={60} defaultValue={webSettings.title ?? ""} placeholder={client.name} autoComplete="off" className={inputClass} /></Field>
                        <Field label="Cor"><input name="color" type="color" defaultValue={webSettings.color ?? "#6d4aff"} className="h-10 w-16 rounded-lg border border-line bg-ground" /></Field>
                      </div>
                      <label className="flex items-start gap-2 text-sm">
                        <input type="checkbox" name="prechat" defaultChecked={!!webSettings.prechat} className="mt-1" />
                        <span>Pedir nome, WhatsApp e e-mail antes do chat <span className="block text-xs text-muted">O visitante só conversa depois de preencher (com a permissão de contato da LGPD). Traz leads completos, mas parte dos visitantes pode desistir.</span></span>
                      </label>
                      <span className="flex flex-wrap gap-2">
                        <button className={buttonClass}>Salvar chat do site</button>
                        <button formAction={disableSiteChat} className={`${ghostButtonClass} text-bad`}>Desligar</button>
                      </span>
                    </form>
                  </div>
                ) : (
                  <form action={enableSiteChat}>{hidden}<button className={buttonClass}>Ligar o chat do site</button></form>
                )
              )}
              {k === "whatsapp" && (
                <div className="flex flex-col gap-3">
                  {wa && wa.status !== "desconectado" && (
                    <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
                      <span className="text-sm font-semibold">Avisos de mensagem (webhook) na Meta</span>
                      <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm">{WEBHOOK_STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
                      <span className="text-xs font-medium">URL de callback</span>
                      <span className="flex flex-wrap items-center gap-2"><code className="break-all rounded-lg bg-ground px-3 py-2 font-mono text-xs">{hookUrl}</code><CopyButton text={hookUrl} label="Copiar" /></span>
                      <span className="text-xs font-medium">Verificar token</span>
                      <span className="flex flex-wrap items-center gap-2"><code className="break-all rounded-lg bg-ground px-3 py-2 font-mono text-xs">{verifyToken}</code><CopyButton text={verifyToken ?? ""} label="Copiar" /></span>
                      {!appSecretReady && <p className="text-xs text-bad">Falta a chave secreta do app da Meta no servidor (META_APP_SECRET). Sem ela a Naya recusa os avisos. Fale com a equipe Naya.</p>}
                      <form action={disconnectWhatsApp}>{hidden}<input type="hidden" name="id" value={wa.id} /><button className={`${ghostButtonClass} text-bad`}>Desconectar</button></form>
                    </div>
                  )}
                  {(!wa || wa.status !== "conectado") && (
                    <>
                      <details open={!wa} className="rounded-lg border border-line p-3">
                        <summary className="cursor-pointer text-sm font-semibold">Onde achar os dados</summary>
                        <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-sm">{WHATSAPP_STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
                      </details>
                      <form action={connectWhatsApp} className="flex flex-col gap-2">
                        {hidden}
                        <div className="flex flex-wrap gap-2">
                          <Field label="Phone Number ID" className="min-w-0 flex-1"><input name="phone_number_id" required inputMode="numeric" autoComplete="off" placeholder="1333516293179938" className={inputClass} /></Field>
                          <Field label="ID da conta do WhatsApp Business" className="min-w-0 flex-1"><input name="waba_id" required inputMode="numeric" autoComplete="off" placeholder="2188574968759610" className={inputClass} /></Field>
                        </div>
                        <Field label="Token do usuário do sistema (começa com EAA)">
                          <input name="token" required type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" placeholder="EAA…" className={inputClass} />
                        </Field>
                        <button className={`${buttonClass} self-start`}>Conectar</button>
                      </form>
                      <p className="text-xs text-muted">O token fica criptografado e nunca aparece na tela de novo. Só a API oficial da Meta: nada de QR Code.</p>
                    </>
                  )}
                </div>
              )}
              {k !== "telegram" && k !== "site" && k !== "whatsapp" && <p className="text-xs text-muted">{k === "messenger" ? "Disponível em breve." : "A conexão fica disponível na próxima fase."}</p>}
              {k === "telegram" && (
                <div className="flex flex-col gap-3">
                  {tg?.status === "conectado" ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <a href={`https://t.me/${tg.name.replace(/^@/, "")}`} target="_blank" rel="noreferrer" className="text-sm font-medium text-accent underline">Abrir {tg.name} no Telegram</a>
                      <form action={disconnectTelegram}>{hidden}<input type="hidden" name="id" value={tg.id} /><button className={`${ghostButtonClass} text-bad`}>Desconectar</button></form>
                    </div>
                  ) : (
                    <>
                      <details open={!tg} className="rounded-lg border border-line p-3">
                        <summary className="cursor-pointer text-sm font-semibold">Como criar o bot (2 minutos)</summary>
                        <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-sm">{TELEGRAM_STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
                      </details>
                      <form action={connectTelegram} className="flex flex-wrap items-end gap-2">
                        {hidden}
                        <Field label="Token do bot (do BotFather)" className="min-w-0 flex-1">
                          <input name="token" required type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" placeholder="123456789:AAH…" className={inputClass} />
                        </Field>
                        <button className={buttonClass}>Conectar</button>
                      </form>
                      <p className="text-xs text-muted">O token fica criptografado e nunca aparece na tela de novo. Com o Telegram conectado, a Naya responde sozinha (Cérebro, menu e IA, como no simulador) e a equipe responde pelo painel em Conversas.</p>
                    </>
                  )}
                </div>
              )}
            </details>
          );
        })}
      </div>
    </div>
  );
}
