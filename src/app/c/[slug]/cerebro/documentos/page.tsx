import { Card, Notice } from "@/components/ui";
import { loadBrain } from "@/lib/brain-data";
import { getClientBySlug } from "@/lib/data";

const KIND = { pdf: "PDF", docx: "Word", texto: "Texto", site: "Página do site" } as const;

// Documentos antigos do Cérebro: SOMENTE LEITURA. Não se envia, pausa, remove nem migra nada por aqui (decisão da Auditoria 2);
// o que já estava ativo continua sendo usado pela Naya. Para ensinar algo novo, use Treinar a Naya.
export default async function BrainDocuments({ params, searchParams }: PageProps<"/c/[slug]/cerebro/documentos">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const brain = await loadBrain(client.id);
  const docs = [...brain.documents].reverse();

  return (
    <div className="flex flex-col gap-4">
      <Notice message={aviso} />
      <div role="note" className="rounded-xl border border-line bg-surface p-4 text-sm">
        <b>Documentos antigos, só para consulta.</b> Não é mais possível enviar novos documentos nem trazer páginas do site. Os que já estavam ativos continuam sendo usados pela Naya.
        Para ensinar algo novo, use <a href={`/c/${slug}/cerebro/entrevista`} className="text-accent underline">Treinar a Naya</a>.
      </div>
      <Card title="Documentos" note={`${docs.length} ${docs.length === 1 ? "documento" : "documentos"}`}>
        <ul className="flex flex-col divide-y divide-line">
          {docs.map((d) => (
            <li key={d.id} className="flex flex-col gap-2 py-3">
              <div className="min-w-0">
                <div className={`font-medium ${d.active ? "" : "text-muted line-through"}`}>{d.name}</div>
                <div className="text-xs text-muted">
                  {KIND[d.kind as keyof typeof KIND]} · {d.status === "pronto" ? `${(d.content?.length ?? 0).toLocaleString("pt-BR")} caracteres` : d.status === "erro" ? "não foi possível ler" : "lendo…"} · {new Date(d.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}{d.uploaded_by_name ? ` · ${d.uploaded_by_name}` : ""}
                  {d.source_url && <> · <a href={d.source_url} target="_blank" rel="noopener" className="text-accent hover:underline">abrir página</a></>}
                  {" · "}{d.active ? "em uso pela Naya" : "pausado"}
                </div>
                {d.error && <p className="text-xs text-bad">{d.error}</p>}
              </div>
              {d.content && (
                <details>
                  <summary className="cursor-pointer text-xs text-accent">Ver o texto que a Naya aprendeu</summary>
                  <p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-lg bg-ground p-3 text-xs text-muted">{d.content.slice(0, 6000)}{d.content.length > 6000 ? "…" : ""}</p>
                </details>
              )}
            </li>
          ))}
          {docs.length === 0 && <li className="py-3 text-sm text-muted">Nenhum documento.</li>}
        </ul>
      </Card>
    </div>
  );
}
