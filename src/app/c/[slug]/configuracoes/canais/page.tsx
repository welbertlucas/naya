import { connectWhatsApp, connectWhatsAppGateway, disconnectWhatsAppGateway, disconnectWhatsApp, rebuildWhatsAppGateway } from "../actions";
import { GatewayChannelCard, pickGatewayCard } from "@/components/gateway-channel-card";
import { CopyButton } from "@/components/copy-button";
import { ChannelBadge, Field, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import { whatsappVerifyToken } from "@/lib/channels/whatsapp";
import { getClientBySlug } from "@/lib/data";
import { gatewayCredentialState } from "@/lib/gateway/connection";
import { loadGatewayPhone } from "@/lib/gateway/phone";
import { gatewayProvisionConfig } from "@/lib/gateway/provision";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const HOW: Record<string, string> = {
  whatsapp: "API oficial da Meta. No começo, a equipe Naya faz a conexão com você na implantação.",
  instagram: "Conta profissional do Instagram, conectada direto (não precisa de página do Facebook).",
  messenger: "Página do Facebook. Chega depois do Instagram.",
};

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
  const supabase = await createClient();
  const { data } = await supabase.from("channels").select("id, kind, name, status, active, external_id, settings").eq("client_id", client.id).order("created_at");
  const { data: gwInstances } = await supabase.from("gateway_instances").select("channel_id, status, connected_at").eq("client_id", client.id);
  const gatewayCard = pickGatewayCard(data ?? [], gwInstances ?? []);
  // Número da sessão conectada: pergunta ao próprio gateway, só quando a linha veio pela sessão (RLS) e está conectada; sem número, a tela não mostra nada.
  const gatewayPhone = gatewayCard?.status === "conectado" ? await loadGatewayPhone(createAdminClient(), { clientId: client.id, channelId: gatewayCard.id }) : null;
  // Credencial do canal do card ausente ou ilegível (ex.: cifrada antes da troca da NAYA_SECRET): o card oferece "Refazer conexão". Só o estado; o valor nunca é lido aqui.
  const gatewayCredentialUnavailable = gatewayCard ? (await gatewayCredentialState(createAdminClient(), { clientId: client.id, channelId: gatewayCard.id })).status !== "ok" : false;
  const byKind = new Map((data ?? []).map((c) => [c.kind, c]));
  const hidden = <input type="hidden" name="slug" value={slug} />;
  // WhatsApp de verdade (Phone Number ID da Meta, só dígitos), e não o canal de exemplo.
  const wa = (data ?? []).filter((c) => c.kind === "whatsapp" && /^\d+$/.test(c.external_id ?? "")).at(-1) ?? null;
  const hookUrl = `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/api/webhooks/whatsapp`;
  const verifyToken = wa ? whatsappVerifyToken() : null;
  const appSecretReady = !!process.env.META_APP_SECRET;

  return (
    <div className="flex flex-col gap-4">
      <Notice message={aviso} />
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {["whatsapp", "instagram", "messenger"].map((k) => {
          const c = k === "whatsapp" ? wa ?? byKind.get(k) : byKind.get(k);
          const real = k === "whatsapp" && wa;
          return (
            <details key={k} open={c?.status !== "conectado"} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3.5">
              <summary className="flex cursor-pointer flex-wrap items-center gap-3">
                <span className="font-display text-base font-semibold">{CHANNEL_LABEL[k]}</span>
                <ChannelBadge kind={k} />
                {c ? <Pill tone={c.status === "conectado" ? "ok" : c.status === "erro" ? "bad" : "muted"}>{c.status === "conectado" ? (real ? "Conectado" : client.demo ? "Conectado (exemplo)" : "Conectado") : c.status === "erro" ? "Com erro" : "Desconectado"}</Pill> : <Pill>Não conectado</Pill>}
                {c && <span className="text-sm text-muted">{c.name}</span>}
              </summary>
              <p className="text-sm text-muted">{HOW[k]}</p>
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
              {k !== "whatsapp" && <p className="text-xs text-muted">{k === "messenger" ? "Disponível em breve." : "A conexão fica disponível na próxima fase."}</p>}
            </details>
          );
        })}
        <GatewayChannelCard slug={slug} card={gatewayCard} phone={gatewayPhone} connect={connectWhatsAppGateway} disconnect={disconnectWhatsAppGateway} credentialUnavailable={gatewayCredentialUnavailable} rebuild={rebuildWhatsAppGateway} rebuildAvailable={gatewayProvisionConfig().ok} />
      </div>
    </div>
  );
}
