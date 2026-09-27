import { deleteDocument, importSite, toggleDocument } from "../actions";
import { BrainDocUpload } from "@/components/brain-client";
import { buttonClass, Card, Field, inputClass, Notice } from "@/components/ui";
import { loadBrain } from "@/lib/brain-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

const KIND = { pdf: "PDF", docx: "Word", texto: "Texto", site: "Página do site" } as const;

export default async function BrainDocuments({ params, searchParams }: PageProps<"/c/[slug]/cerebro/documentos">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const [brain, perms] = await Promise.all([loadBrain(client.id), myPerms(client.id)]);
  const canEdit = hasPerm(perms, "cerebro");
  const hidden = (<><input type="hidden" name="slug" value={slug} /><input type="hidden" name="back" value="cerebro/documentos" /></>);
  const docs = [...brain.documents].reverse();

  return (
    <div className="flex flex-col gap-4">
      <Notice message={aviso} />
      {canEdit && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <BrainDocUpload slug={slug} clientId={client.id} />
          <Card title="Trazer uma página do site" note="o texto da página vira conhecimento da Naya">
            <form action={importSite} className="flex flex-col gap-2">
              {hidden}
              <Field label="Endereço da página"><input name="url" required placeholder="https://www.suaempresa.com.br/servicos" className={inputClass} /></Field>
              <button className={`${buttonClass} self-start`}>Ler a página</button>
            </form>
            <p className="text-xs text-muted">Uma página por vez (ex.: serviços, sobre, perguntas frequentes). Para atualizar, remova e traga de novo.</p>
          </Card>
        </div>
      )}

      <Card title="Documentos" note="a Naya usa só os que estão ativos">
        <ul className="flex flex-col divide-y divide-line">
          {docs.map((d) => (
            <li key={d.id} className="flex flex-col gap-2 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className={`font-medium ${d.active ? "" : "text-muted line-through"}`}>{d.name}</div>
                  <div className="text-xs text-muted">
                    {KIND[d.kind as keyof typeof KIND]} · {d.status === "pronto" ? `${(d.content?.length ?? 0).toLocaleString("pt-BR")} caracteres` : d.status === "erro" ? "não foi possível ler" : "lendo…"} · {new Date(d.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}{d.uploaded_by_name ? ` · ${d.uploaded_by_name}` : ""}
                    {d.source_url && <> · <a href={d.source_url} target="_blank" rel="noopener" className="text-accent hover:underline">abrir página</a></>}
                  </div>
                  {d.error && <p className="text-xs text-bad">{d.error}</p>}
                </div>
                {canEdit && (
                  <div className="flex items-center gap-3 text-xs">
                    {d.status === "pronto" && (
                      <form action={toggleDocument}>{hidden}<input type="hidden" name="id" value={d.id} /><input type="hidden" name="active" value={String(!d.active)} />
                        <button className="text-accent hover:underline">{d.active ? "Pausar" : "Reativar"}</button>
                      </form>
                    )}
                    <form action={deleteDocument}>{hidden}<input type="hidden" name="id" value={d.id} /><button className="text-muted hover:text-bad">Remover</button></form>
                  </div>
                )}
              </div>
              {d.content && (
                <details>
                  <summary className="cursor-pointer text-xs text-accent">Ver o texto que a Naya aprendeu</summary>
                  <p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-lg bg-ground p-3 text-xs text-muted">{d.content.slice(0, 4000)}{d.content.length > 4000 ? "…" : ""}</p>
                </details>
              )}
            </li>
          ))}
          {docs.length === 0 && <li className="py-3 text-sm text-muted">Nenhum documento ainda.</li>}
        </ul>
        <p className="text-xs text-muted">Até 20 mil caracteres de cada documento entram no conhecimento. PDFs escaneados (foto) não têm texto para ler.</p>
      </Card>
    </div>
  );
}
