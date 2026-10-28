import Link from "next/link";
import { saveTemplate, deleteTemplate } from "@/app/c/[slug]/actions";
import { ImageField } from "@/components/image-field";
import { TemplateEditor } from "@/components/template-editor";
import { buttonClass, Field, inputClass } from "@/components/ui";
import { AGENDA_PURPOSES, templateNeedsAgenda } from "@/lib/templates";

const CATEGORIES: Record<string, string> = {
  boas_vindas: "Boas-vindas", confirmacao: "Confirmação", lembrete: "Lembrete", aniversario: "Aniversário",
  retorno: "Retorno", reativacao: "Reativação", pos_atendimento: "Pós-atendimento", nps: "Pesquisa de satisfação", geral: "Geral",
};
const META: Record<string, string> = { utilidade: "Utilidade (mais barato)", marketing: "Marketing" };
const STATUS_META: Record<string, string> = { rascunho: "Rascunho", em_analise: "Em análise na Meta", aprovado: "Aprovado pela Meta", recusado: "Recusado pela Meta" };

export function WhatsAppTemplates({
  slug, clientId, templates, vars, example, agendaOff, canEdit,
}: {
  slug: string;
  clientId: string;
  agendaOff: boolean;
  canEdit: boolean;
  templates: { id: string; name: string; purpose: string; category: string; status: string; body: string; image_url: string | null; updated_by: string | null; updated_at: string }[];
  vars: { key: string; label: string }[];
  example: Record<string, string>;
}) {
  const form = (t?: (typeof templates)[number]) => (
    <form action={saveTemplate} className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <input type="hidden" name="slug" value={slug} />
      {t && <input type="hidden" name="id" value={t.id} />}
      <Field label="Nome do modelo"><input name="name" required defaultValue={t?.name} className={inputClass} /></Field>
      <Field label="Para que serve">
        <select name="purpose" defaultValue={t?.purpose ?? "geral"} className={inputClass}>
          {Object.entries(CATEGORIES).filter(([k]) => !agendaOff || !AGENDA_PURPOSES.includes(k) || k === t?.purpose).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Tipo na Meta (WhatsApp)">
        <select name="category" defaultValue={t?.category ?? "utilidade"} className={inputClass}>
          {Object.entries(META).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <div className="md:col-span-2"><TemplateEditor name="body" defaultValue={t?.body} variables={vars} example={example} /></div>
      <div className="md:col-span-2"><ImageField clientId={clientId} defaultUrl={t?.image_url} label="Imagem (opcional): vai junto com o texto, como no WhatsApp" /></div>
      <button className={`${buttonClass} justify-self-start`}>Salvar modelo</button>
    </form>
  );
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        Modelo do WhatsApp é o texto que a Meta precisa aprovar para a empresa mandar mensagem fora da conversa. Para um rascunho livre de legenda ou copy, use <Link href={`/c/${slug}/campanhas/legendas`} className="text-accent hover:underline">Textos e copys</Link>.
        As variáveis entre chaves são preenchidas com os dados de cada cliente na hora do envio. Os modelos de utilidade (confirmação, lembrete) custam menos que os de marketing.
      </p>
      {!canEdit && <p className="text-sm text-warn">Seu perfil vê os modelos, mas só quem tem acesso ao Radar pode criar ou editar.</p>}
      {canEdit && (
        <details className="rounded-xl border border-line bg-surface p-4">
          <summary className="cursor-pointer font-display text-base font-semibold">Novo modelo</summary>
          <div className="mt-3">{form()}</div>
        </details>
      )}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {templates.map((t) => (
          <section key={t.id} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-semibold">{t.name}</h3>
              <span className="flex gap-1"><span className="rounded-full bg-ground px-2 py-0.5 text-xs text-muted">{CATEGORIES[t.purpose] ?? t.purpose}</span><span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent-ink">{STATUS_META[t.status] ?? t.status}</span></span>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {t.image_url && <img src={t.image_url} alt="" className="max-h-40 w-fit rounded-lg border border-line object-cover" />}
            <p className="whitespace-pre-wrap text-sm text-muted">{t.body}</p>
            {agendaOff && templateNeedsAgenda(t) && <span className="text-xs text-warn">Precisa da Agenda, que está desligada: não aparece para escolher nos envios.</span>}
            <span className="text-xs text-muted">{t.updated_by ? `Editado por ${t.updated_by}` : "Modelo padrão"}</span>
            {canEdit && <details>
              <summary className="cursor-pointer text-sm text-accent">Editar</summary>
              <div className="mt-3 flex flex-col gap-2">
                {form(t)}
                <form action={deleteTemplate}>
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="id" value={t.id} />
                  <button className="rounded-md px-2 py-1.5 text-xs text-muted hover:bg-bad-soft hover:text-bad">Excluir modelo</button>
                </form>
              </div>
            </details>}
          </section>
        ))}
      </div>
    </div>
  );
}

