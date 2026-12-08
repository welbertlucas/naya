import { addCloseReason, deleteMenuItem, deleteQuickReply, saveEmailRequestModeConversas, saveEmailRequestTextConversas, saveEncerramentoText, saveMenuItem, saveMenuSettings, saveQuickReply, toggleCloseReason, toggleEncerramento } from "../actions";
import { EmailRequestMessageField } from "@/components/email-request-message-field";
import { EMAIL_REQUEST_MODES, emailRequestMode } from "@/lib/email-request-mode";
import { ImageField } from "@/components/image-field";
import { MenuItemsOrder } from "@/components/menu-items-order";
import { MenuOptionsOrder } from "@/components/menu-options-order";
import { Card, DragHandleIcon, Field, Notice, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { resolveConfirmacaoText } from "@/lib/confirmacao-chat-rules";
import { getClientBySlug } from "@/lib/data";
import { resolveEmailRequestText } from "@/lib/lead-rules";
import { MENU_OPTIONS } from "@/lib/reply";
import { createClient } from "@/lib/supabase/server";
import { isModuleOff } from "@/lib/module-access-data";
import { plural } from "@/lib/format";

// Respostas rápidas (a equipe digita "/atalho" na conversa), menu com números e motivos de encerramento.
export default async function ConversationSettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/conversas">) {
  const { slug } = await params;
  const { aviso, editar } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [{ data: quick }, { data: reasons }, { data: ai }, { data: items }, { data: confirmacao }, { data: leadMsg }, { data: encerramento }] = await Promise.all([
    supabase.from("quick_replies").select("id, shortcut, title, body, category, image_url, created_by_name").eq("client_id", client.id).order("category").order("shortcut"),
    supabase.from("close_reasons").select("id, name, active").eq("client_id", client.id).order("sort"),
    supabase.from("ai_settings").select("menu_enabled, menu_options, menu_greeting").eq("client_id", client.id).maybeSingle(),
    supabase.from("menu_items").select("id, label, answer").eq("client_id", client.id).order("sort").order("created_at"),
    supabase.from("automations").select("id, active, steps").eq("client_id", client.id).eq("kind", "confirmacao").order("created_at").limit(1).maybeSingle(),
    // Coluna nova: se o banco ainda não a tiver, a consulta devolve erro e vale o texto padrão.
    supabase.from("client_settings").select("lead_email_message, lead_email_enabled, lead_email_required").eq("client_id", client.id).maybeSingle(),
    supabase.from("automations").select("id, active, steps").eq("client_id", client.id).eq("kind", "encerramento").order("created_at").limit(1).maybeSingle(),
  ]);
  const emailRequestText = resolveEmailRequestText((leadMsg as { lead_email_message?: string | null } | null)?.lead_email_message);
  const emailMode = emailRequestMode(leadMsg as { lead_email_enabled?: boolean | null; lead_email_required?: boolean | null } | null);
  const encerramentoText = String((encerramento?.steps as { text?: string }[] | null)?.[0]?.text ?? "");
  // O que o cliente recebe: o texto salvo da máquina "Confirmação 24h antes" (ou o padrão, se nunca foi personalizado). A mesma mensagem que a tela de Máquinas edita.
  const agendaOff = await isModuleOff(client.id, "agenda", "ui:conversas"); // M6: sem a Agenda, a confirmação de agendamento não aparece
  const confirmacaoText = resolveConfirmacaoText((confirmacao?.steps as { text?: string }[] | null)?.[0]?.text);
  const editing = (quick ?? []).find((q) => q.id === editar) ?? null;
  const hidden = <input type="hidden" name="slug" value={slug} />;

  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      <Card title="Respostas automáticas" note="mensagens que a Naya manda sozinha para o cliente">
        <div data-auto-reply="pedido-email" className="flex flex-col gap-3">
          <h3 className="font-display text-base font-semibold">Cadastro do e-mail do contato</h3>
          <p className="text-sm text-muted">
            A Naya pede o e-mail de quem ainda não tem e-mail cadastrado, depois de saber o nome. Quem já tem nunca é perguntado. Sem um e-mail válido o atendimento não continua; a pergunta do cliente fica guardada e é respondida assim que ele informa.
          </p>
          <form action={saveEmailRequestModeConversas} className="flex flex-col gap-2" data-email-request-mode>
            {hidden}
            {EMAIL_REQUEST_MODES.map((m) => (
              <label key={m.key} className="flex items-start gap-2 text-sm">
                <input type="radio" name="mode" value={m.key} defaultChecked={emailMode === m.key} className="mt-1" />
                <span><b className="font-medium">{m.label}</b><span className="block text-xs text-muted">{m.hint}</span></span>
              </label>
            ))}
            <button className={`${buttonClass} self-start`}>Salvar</button>
          </form>
          <EmailRequestMessageField slug={slug} text={emailRequestText} action={saveEmailRequestTextConversas} />
        </div>
        {encerramento && (
          <div data-auto-reply="encerramento" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold">Encerramento por inatividade ({encerramento.active ? "ligado" : "desligado"})</h3>
              <form action={toggleEncerramento}>
                {hidden}<input type="hidden" name="active" value={String(!encerramento.active)} />
                <button className={encerramento.active ? ghostButtonClass : buttonClass}>{encerramento.active ? "Desligar" : "Ligar"}</button>
              </form>
            </div>
            <p className="text-sm text-muted">
              Só nas conversas que estão com a IA, nunca quando alguém da equipe está atendendo. Se o cliente fica 20 minutos sem responder, a Naya manda o aviso abaixo; 15 minutos depois, sem resposta, a conversa é encerrada (sem outra mensagem). Se o cliente voltar a escrever, a contagem recomeça. Desligado, as conversas só fecham pela equipe.
            </p>
            <form action={saveEncerramentoText} className="flex flex-col gap-2" data-encerramento-text>
              {hidden}
              <label className="flex flex-col gap-1 text-xs text-muted">Mensagem do aviso
                <textarea name="text" rows={4} required maxLength={2000} defaultValue={encerramentoText} className={inputClass} />
              </label>
              <button className={`${buttonClass} self-start`}>Salvar mensagem</button>
            </form>
          </div>
        )}
        {confirmacao && !agendaOff && (
          <div data-auto-reply="confirmacao" className="flex flex-col gap-3">
            <h3 className="font-display text-base font-semibold">Confirmação de agendamento</h3>
            <p className="text-sm text-muted">
              Enviada 24 horas antes do horário pela máquina “Confirmação 24h antes” ({confirmacao.active ? "ligada" : "desligada"}; ligue ou desligue em <a className="underline" href={`/c/${slug}/maquinas`}>Máquinas</a>).
              O cliente responde com o número da opção ou por texto.
            </p>
            <p data-confirmacao-text className="whitespace-pre-wrap rounded-lg border border-line bg-ground p-3 text-sm">{confirmacaoText}</p>
            <a className="self-start text-sm text-accent hover:underline" href={`/c/${slug}/maquinas/${confirmacao.id}#mensagem`}>Editar em Máquinas</a>
          </div>
        )}
      </Card>
      <Card title="Usar o menu com números" note="quando o Cérebro não acha a resposta, a Naya manda esse menu para o cliente escolher com um número">
        <form id="menu-novo" action={saveMenuItem}>{hidden}</form>
        {(items ?? []).map((m) => (
          <span key={m.id} hidden>
            <form id={`menu-${m.id}`} action={saveMenuItem}>{hidden}<input type="hidden" name="id" value={m.id} /></form>
            <form id={`menu-del-${m.id}`} action={deleteMenuItem}>{hidden}<input type="hidden" name="id" value={m.id} /></form>
          </span>
        ))}
        <form action={saveMenuSettings} className="flex flex-col gap-3">
          {hidden}
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="menu_enabled" defaultChecked={ai?.menu_enabled ?? true} /> Usar o menu com números</label>
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted">Opções prontas — arraste pelo <DragHandleIcon /> para mudar a ordem (e o número)</span>
            <MenuOptionsOrder options={Object.entries(MENU_OPTIONS).map(([key, label]) => ({ key, label }))} selected={(ai?.menu_options as string[] | null) ?? Object.keys(MENU_OPTIONS)} />
          </div>
          <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
            <span className="text-sm font-medium">Opções próprias do menu</span>
            <span className="text-xs text-muted">Crie opções com o texto que a Naya responde quando o cliente escolher o número (ex.: “Planos da academia”). Aparecem depois das opções acima. Arraste pelo <DragHandleIcon /> para mudar a ordem (e o número) de cada uma.</span>
            {(items ?? []).length > 0 && <MenuItemsOrder slug={slug} items={items ?? []} />}
            <div className="flex flex-col gap-1.5 border-t border-line pt-2 sm:flex-row sm:items-start">
              <input form="menu-novo" name="label" maxLength={60} placeholder="Nome da opção" autoComplete="off" className={`${inputClass} sm:w-48`} />
              <textarea form="menu-novo" name="answer" maxLength={2000} rows={2} placeholder="O que a Naya responde quando o cliente escolher esta opção" className={`${inputClass} flex-1`} />
              <button form="menu-novo" className="rounded-lg bg-accent px-3 py-2 text-xs font-medium text-white">Adicionar opção</button>
            </div>
          </div>
          <Field label="Mensagem de boas-vindas do menu (opcional)"><input name="menu_greeting" autoComplete="off" data-1p-ignore data-lpignore="true" defaultValue={ai?.menu_greeting ?? ""} maxLength={300} placeholder="Oi! Eu sou a Naya, do Studio Exemplo. Como posso ajudar?" className={inputClass} /></Field>
          <button className={`${buttonClass} self-start`}>Salvar menu com números</button>
        </form>
      </Card>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1.4fr_1fr]">
        <div className="flex flex-col gap-4">
          <Card title={editing ? `Editar /${editing.shortcut}` : "Nova resposta rápida"}>
            <form action={saveQuickReply} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {hidden}{editing && <input type="hidden" name="id" value={editing.id} />}
              <Field label="Atalho (a equipe digita /atalho)"><input name="shortcut" required maxLength={30} defaultValue={editing?.shortcut ?? ""} placeholder="preco" className={inputClass} /></Field>
              <Field label="Título"><input name="title" required maxLength={80} defaultValue={editing?.title ?? ""} placeholder="Tabela de preços" className={inputClass} /></Field>
              <Field label="Categoria (opcional)" className="sm:col-span-2"><input name="category" maxLength={40} defaultValue={editing?.category ?? ""} placeholder="Agenda, Preços, Pós-atendimento…" className={inputClass} /></Field>
              <Field label="Texto" className="sm:col-span-2"><textarea name="body" required rows={4} maxLength={2000} defaultValue={editing?.body ?? ""} placeholder="Oi {primeiro_nome}! Segue nossa tabela…" className={inputClass} /></Field>
              <div className="sm:col-span-2"><ImageField key={editing?.id ?? "nova"} clientId={client.id} defaultUrl={editing?.image_url} label="Imagem (opcional): vai junto quando a equipe usar o atalho" /></div>
              <p className="text-xs text-muted sm:col-span-2">Preenchidos sozinhos: {"{primeiro_nome}"}, {"{nome}"}, {"{atendente}"} e {"{empresa}"}.</p>
              <div className="flex gap-2 sm:col-span-2">
                <button className={buttonClass}>{editing ? "Salvar alterações" : "Criar resposta rápida"}</button>
                {editing && <a href={`/c/${slug}/configuracoes/conversas`} className="rounded-lg border border-line px-4 py-2 text-sm">Cancelar</a>}
              </div>
            </form>
          </Card>
          <Card title="Respostas rápidas" note={`${(quick ?? []).length} ${plural((quick ?? []).length, "cadastrada", "cadastradas")}`}>
            {(quick ?? []).length ? (
              <ul className="flex flex-col divide-y divide-line">
                {(quick ?? []).map((q) => (
                  <li key={q.id} className="flex flex-col gap-1 py-3">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span><b className="font-mono">/{q.shortcut}</b> <span className="text-sm">{q.title}</span>{q.category && <span className="ml-2 text-xs text-muted">{q.category}</span>}</span>
                      <span className="flex gap-3 text-xs">
                        <a href={`?editar=${q.id}`} className="text-accent hover:underline">Editar</a>
                        <form action={deleteQuickReply}>{hidden}<input type="hidden" name="id" value={q.id} /><button className="text-muted hover:text-bad">Remover</button></form>
                      </span>
                    </span>
                    <p className="whitespace-pre-wrap text-sm text-muted">{q.body}</p>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {q.image_url && <img src={q.image_url} alt="" className="size-20 rounded-lg border border-line object-cover" />}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Nenhuma ainda. Comece pelas perguntas que a equipe mais responde: preço, endereço, confirmação de horário.</p>}
          </Card>
        </div>
        <Card title="Motivos de encerramento" note="a equipe escolhe um ao encerrar">
          <ul className="flex flex-col divide-y divide-line">
            {(reasons ?? []).map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span className={r.active ? "" : "text-muted line-through"}>{r.name}</span>
                <form action={toggleCloseReason}>{hidden}<input type="hidden" name="id" value={r.id} /><input type="hidden" name="active" value={r.active ? "0" : "1"} />
                  <button className="text-xs text-muted hover:text-accent">{r.active ? "Desativar" : "Reativar"}</button>
                </form>
              </li>
            ))}
          </ul>
          <form action={addCloseReason} className="mt-3 flex gap-2">
            {hidden}
            <input name="name" required maxLength={60} placeholder="Novo motivo" className={`${inputClass} min-w-0 flex-1`} />
            <button className={buttonClass}>Incluir</button>
          </form>
          <p className="mt-2 text-xs text-muted">A contagem por motivo aparece no Dashboard.</p>
        </Card>
      </div>
    </div>
  );
}
