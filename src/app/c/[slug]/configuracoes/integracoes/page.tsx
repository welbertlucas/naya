import { deleteIntegration, sendTestEvent, setIntegrationStatus, setLinkDomains } from "./actions";
import { CreateIntegration, RotateKey } from "@/components/integracoes-client";
import { Card, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

const STATUS: Record<string, { tone: "ok" | "warn" | "muted" | "bad"; text: string }> = {
  registrado: { tone: "ok", text: "Registrado" }, contato_desconhecido: { tone: "warn", text: "Contato desconhecido" }, contato_descadastrado: { tone: "warn", text: "Contato descadastrado" }, recusado: { tone: "bad", text: "Recusado" },
};
const TYPE: Record<string, string> = { "cobranca.falhou": "Cobrança falhou", "cobranca.paga": "Cobrança paga", "checkout.abandonado": "Checkout não concluído", "aviso.personalizado": "Aviso personalizado" };
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

// Integrações: o sistema do cliente avisa a Naya (cobrança que falhou, checkout não concluído). Nesta fase a Naya só RECEBE e REGISTRA o aviso: nenhuma mensagem é enviada.
export default async function Integrations({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/integracoes">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [{ data: endpoints, error }, { data: events }] = await Promise.all([
    supabase.from("integration_endpoints").select("id, name, status, per_minute, link_domains, created_at, rotated_at, last_event_at").eq("client_id", client.id).order("created_at"),
    supabase.from("integration_events").select("id, endpoint_id, event_type, is_test, status, reason, contact_phone_tail, received_at").eq("client_id", client.id).order("received_at", { ascending: false }).limit(30),
  ]);
  const hidden = <input type="hidden" name="slug" value={slug} />;
  if (error) return <div className="flex flex-col gap-5"><Notice message={aviso} /><Card title="Integrações"><p className="text-sm text-muted">As integrações ainda não estão disponíveis neste ambiente. Elas aparecem aqui assim que forem liberadas.</p></Card></div>;
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const list = endpoints ?? [];

  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      <Notice tone="warn">Nesta fase a Naya só <strong>recebe e registra</strong> os avisos do sistema do seu negócio. Nenhuma mensagem é enviada a ninguém: o envio vem em uma etapa seguinte, com a sua aprovação.</Notice>

      <Card title="Suas integrações" note="o sistema do seu negócio avisa a Naya por um endereço próprio, com uma chave">
        {list.length === 0 && <p className="text-sm text-muted">Você ainda não tem integrações. Crie a primeira abaixo.</p>}
        <ul className="flex flex-col gap-3">
          {list.map((e) => (
            <li key={e.id} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center gap-2"><strong className="font-medium">{e.name}</strong><Pill tone={e.status === "ativa" ? "ok" : "muted"}>{e.status === "ativa" ? "Ativa" : "Pausada"}</Pill>
                <span className="text-xs text-muted">{e.last_event_at ? `último aviso em ${when(e.last_event_at)}` : "nenhum aviso ainda"}{e.rotated_at ? ` · chave trocada em ${when(e.rotated_at)}` : ""}</span></div>
              <p className="mt-2 text-xs text-muted">Endereço</p>
              <code className="break-all rounded bg-ground px-2 py-1 text-xs">{`${site}/api/integracoes/${e.id}/avisos`}</code>
              <div className="mt-3 flex flex-wrap gap-2">
                <form action={sendTestEvent}>{hidden}<input type="hidden" name="id" value={e.id} /><button className={buttonClass}>Enviar aviso de teste</button></form>
                <form action={setIntegrationStatus}>{hidden}<input type="hidden" name="id" value={e.id} /><input type="hidden" name="status" value={e.status === "ativa" ? "pausada" : "ativa"} /><button className={ghostButtonClass}>{e.status === "ativa" ? "Pausar" : "Ativar"}</button></form>
              </div>
              <div className="mt-3"><RotateKey slug={slug} id={e.id} /></div>
              <form action={setLinkDomains} className="mt-3 flex flex-col gap-2">
                {hidden}<input type="hidden" name="id" value={e.id} />
                <label className="flex flex-col gap-1 text-xs text-muted">Domínios permitidos nos links de pagamento (um por linha)
                  <textarea name="domains" rows={2} defaultValue={(e.link_domains ?? []).join("\n")} placeholder="pagamentos.suaempresa.com.br" className={inputClass} />
                </label>
                <div><button className={ghostButtonClass}>Salvar domínios</button><span className="ml-2 text-xs text-muted">Sem domínio cadastrado, nenhum link poderá ser enviado depois.</span></div>
              </form>
              <form action={deleteIntegration} className="mt-3 border-t border-line pt-3">{hidden}<input type="hidden" name="id" value={e.id} /><button className="text-xs text-muted hover:text-bad">Remover esta integração, a chave e os avisos</button></form>
            </li>
          ))}
        </ul>
        <div className="border-t border-line pt-4"><CreateIntegration slug={slug} /></div>
      </Card>

      <Card title="Avisos recebidos" note="os 30 mais recentes">
        {(events ?? []).length === 0 ? <p className="text-sm text-muted">Nenhum aviso ainda. Use “Enviar aviso de teste” para ver como aparece.</p> : (
          <ul className="flex flex-col divide-y divide-line text-sm">
            {(events ?? []).map((v) => {
              const st = STATUS[v.status] ?? { tone: "muted" as const, text: v.status };
              return (
                <li key={v.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="tabular-nums text-xs text-muted">{when(v.received_at)}</span>
                  <strong className="font-medium">{TYPE[v.event_type] ?? v.event_type}</strong>
                  <Pill tone={st.tone}>{st.text}</Pill>
                  {v.is_test && <Pill tone="muted">Teste</Pill>}
                  {v.contact_phone_tail && <span className="text-xs text-muted">telefone final {v.contact_phone_tail}</span>}
                  {v.reason && <span className="text-xs text-muted">{v.reason}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Como o sistema do cliente envia um aviso" note="para quem faz a integração">
        <p className="text-sm text-muted">O sistema faz um <code>POST</code> no endereço da integração com o corpo em JSON e dois cabeçalhos: <code>X-Naya-Data</code> (a hora do envio, em segundos desde 1970) e <code>X-Naya-Assinatura</code> (HMAC-SHA256 em hexadecimal de <code>{"{data}.{corpo}"}</code>, usando a chave). Avisos com mais de 5 minutos de diferença são recusados, e o mesmo <code>id</code> nunca é tratado duas vezes.</p>
        <pre className="overflow-x-auto rounded-lg bg-ground p-3 text-xs">{`{
  "id": "cobranca-8841",
  "tipo": "cobranca.falhou",
  "contato": { "telefone": "+5527999999999", "nome": "Carla" },
  "dados": { "valor": "129,90", "vencimento": "2026-10-30", "plano": "Mensal", "link": "https://pagamentos.suaempresa.com.br/abc" }
}`}</pre>
        <p className="text-xs text-muted">Tipos: <code>cobranca.falhou</code> (o contato entra na lista de Marketing Digital &gt; Cobranças), <code>cobranca.paga</code> (o contato sai da lista), <code>checkout.abandonado</code>, <code>aviso.personalizado</code>. Se o telefone não for de um contato da empresa, o aviso é registrado como “Contato desconhecido” e nada é enviado.</p>
      </Card>
    </div>
  );
}
