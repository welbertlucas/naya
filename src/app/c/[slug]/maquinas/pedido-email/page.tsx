import { saveEmailRequestMode, toggleEmailRequest } from "../actions";
import { EmailRequestMessageField } from "@/components/email-request-message-field";
import { buttonClass, Card, ghostButtonClass, NoAccess, Notice, PageHeader, Pill } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { EMAIL_REQUEST_MODES, emailRequestMode } from "@/lib/email-request-mode";
import { resolveEmailRequestText } from "@/lib/lead-rules";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

// Cadastro do e-mail do contato (antes "Pedido de e-mail"): o cartão da camada "Primeiro atendimento" de Máquinas. Não envia nada pela fila de máquinas: é o primeiro passo da conversa com quem ainda não tem e-mail cadastrado.
// Quem tem acesso às Máquinas vê; gravar exige a permissão de Configurações (a regra do banco), então sem ela a tela só mostra.
export default async function PedidoEmailPage({ params, searchParams }: PageProps<"/c/[slug]/maquinas/pedido-email">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "automacoes")) return <NoAccess area="Máquinas" moduleOff={await permBlockedByModule(client.id, "automacoes", "tela")} />;
  const canEdit = hasPerm(perms, "configuracoes");
  const supabase = await createClient();
  const { data: s } = await supabase.from("client_settings").select("lead_email_enabled, lead_email_required, lead_email_message").eq("client_id", client.id).maybeSingle();
  const mode = emailRequestMode(s);
  const on = mode !== "off";
  const text = resolveEmailRequestText((s as { lead_email_message?: string | null } | null)?.lead_email_message);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: "Cadastro do e-mail do contato" }]} title="Cadastro do e-mail do contato" pill={on ? <Pill tone="ok">Ligado</Pill> : <Pill tone="muted">Desligado</Pill>}
        actions={canEdit ? (
          <form action={toggleEmailRequest}>
            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="active" value={String(!on)} />
            <button className={on ? ghostButtonClass : buttonClass}>{on ? "Desligar" : "Ligar"}</button>
          </form>
        ) : undefined} />
      <Notice message={typeof aviso === "string" ? aviso : undefined} />
      {!canEdit && <Notice tone="warn">Seu perfil vê o pedido de e-mail, mas só quem tem acesso às Configurações pode alterar.</Notice>}

      <Card title="Como funciona">
        <p className="text-sm text-muted">A Naya pede o e-mail de quem ainda não tem e-mail cadastrado. Quem já tem nunca é perguntado. O pedido acontece dentro da conversa, no canal em que o cliente fala com a empresa, e não passa pela fila de envios das máquinas.</p>
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-muted">Quando começa</dt><dd>Na conversa com um contato sem e-mail</dd></div>
          <div><dt className="text-xs text-muted">O que acontece depois</dt><dd>O atendimento só continua com um e-mail válido; a pergunta do cliente fica guardada e é respondida assim que ele informa.</dd></div>
        </dl>
      </Card>

      <Card id="quando" title="Quando pedir">
        <form action={saveEmailRequestMode} className="flex flex-col gap-3">
          <input type="hidden" name="slug" value={slug} />
          <fieldset disabled={!canEdit} className="flex flex-col gap-3">
            {EMAIL_REQUEST_MODES.map((m) => (
              <label key={m.key} className="flex items-start gap-2 text-sm">
                <input type="radio" name="mode" value={m.key} defaultChecked={mode === m.key} className="mt-1" />
                <span><b className="font-medium">{m.label}</b><span className="block text-xs text-muted">{m.hint}</span></span>
              </label>
            ))}
          </fieldset>
          {canEdit && <button className={`${buttonClass} self-start`}>Salvar</button>}
        </form>
      </Card>

      <Card id="mensagem" title="Mensagem" note="o que a Naya escreve ao pedir o e-mail">
        {canEdit ? <EmailRequestMessageField slug={slug} text={text} /> : <p data-email-request-text className="whitespace-pre-wrap rounded-lg border border-line bg-ground p-3 text-sm">{text}</p>}
      </Card>
    </div>
  );
}
