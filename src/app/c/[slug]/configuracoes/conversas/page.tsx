import { addCloseReason, deleteQuickReply, saveQuickReply, toggleCloseReason } from "../actions";
import { ImageField } from "@/components/image-field";
import { Card, Field, Notice, buttonClass, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

// Respostas rápidas (a equipe digita "/atalho" na conversa) e motivos de encerramento (viram relatório no Dashboard).
export default async function ConversationSettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/conversas">) {
  const { slug } = await params;
  const { aviso, editar } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [{ data: quick }, { data: reasons }] = await Promise.all([
    supabase.from("quick_replies").select("id, shortcut, title, body, category, image_url, created_by_name").eq("client_id", client.id).order("category").order("shortcut"),
    supabase.from("close_reasons").select("id, name, active").eq("client_id", client.id).order("sort"),
  ]);
  const editing = (quick ?? []).find((q) => q.id === editar) ?? null;
  const hidden = <input type="hidden" name="slug" value={slug} />;

  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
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
          <Card title="Respostas rápidas" note={`${(quick ?? []).length} cadastrada(s)`}>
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
