import Link from "next/link";
import { deleteIntegration, sendTestEvent, setIntegrationStatus, setLinkDomains } from "./actions";
import { createEvoConnector, reenableEvo, saveEvoToken, testEvoConnection } from "./evo-actions";
import { CreateIntegration, RotateKey } from "@/components/integracoes-client";
import { Card, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { BOOT_DAY_CAP, DAY_CAP, MONTH_CAP, dayCapFor, localNow } from "@/lib/evo/rules";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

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
  const [{ data: endpoints, error }, { data: events }, { data: evoRows }] = await Promise.all([
    supabase.from("integration_endpoints").select("id, name, status, per_minute, link_domains, created_at, rotated_at, last_event_at").eq("client_id", client.id).order("created_at"),
    supabase.from("integration_events").select("id, endpoint_id, event_type, is_test, status, reason, contact_phone_tail, received_at").eq("client_id", client.id).order("received_at", { ascending: false }).limit(30),
    supabase.from("evo_connectors").select("id, endpoint_id, start_date, fallback_link, status, off_reason, run_hour, last_run_date, last_ok_at, last_error, last_result, req_day_date, req_day, req_month, req_month_count, mirror_loaded").eq("client_id", client.id).order("created_at"),
  ]);
  const hidden = <input type="hidden" name="slug" value={slug} />;
  if (error) return <div className="flex flex-col gap-5"><Notice message={aviso} /><Card title="Integrações"><p className="text-sm text-muted">As integrações ainda não estão disponíveis neste ambiente. Elas aparecem aqui assim que forem liberadas.</p></Card></div>;
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const evo = evoRows ?? []; // tabela ausente (migration não aplicada): sem conector, e a tela segue igual
  const evoEndpoints = new Set(evo.map((x) => x.endpoint_id as string));
  const list = (endpoints ?? []).filter((e) => !evoEndpoints.has(e.id));
  const t = localNow(new Date(), client.timezone ?? "America/Sao_Paulo");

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

      <Card title="EVO (W12)" note="a Naya lê o EVO da academia uma vez por dia: os alunos viram contatos e, com a máquina Cobrança recusada (EVO) ligada, quem deve entra na lista de Cobranças">
        <p className="text-sm text-muted">Só consulta: a Naya não muda nada no EVO e não envia mensagem nenhuma daqui. Use um token criado no EVO só para a Naya, com as permissões <strong>Contas Receber - Consulta</strong> e <strong>Cliente - Consulta</strong>. O teto da Naya é de {DAY_CAP} requisições por dia e {MONTH_CAP} por mês; na primeira importação dos alunos, até {BOOT_DAY_CAP} por dia, sempre guardando o necessário para a leitura diária.</p>
        {evo.length === 0 ? (
          <form action={createEvoConnector} className="flex flex-col gap-3 border-t border-line pt-3" autoComplete="off">
            {hidden}
            <label className="flex flex-col gap-1 text-xs text-muted">DNS do EVO (aparece junto com o token)<input name="dns" required maxLength={80} className={inputClass} autoComplete="off" /></label>
            <label className="flex flex-col gap-1 text-xs text-muted">Token do EVO<input name="token" type="password" required maxLength={200} className={inputClass} autoComplete="new-password" /></label>
            <label className="flex flex-col gap-1 text-xs text-muted">Cobrar dívidas com vencimento a partir de<input name="start_date" type="date" defaultValue={t.day} className={inputClass} /></label>
            <label className="flex flex-col gap-1 text-xs text-muted">Link de pagamento de reserva (opcional: usado só se o EVO não mandar o link da cobrança)<input name="fallback_link" type="url" maxLength={500} placeholder="https://" className={inputClass} /></label>
            <div><button className={buttonClass}>Ligar o conector do EVO</button></div>
          </form>
        ) : evo.map((x) => {
          const res = (x.last_result ?? {}) as { ausencias?: number; ausencias_sem_contato?: number; novos?: number; sem_celular?: number; pagos?: number; espelho?: number; contatos?: number; maquina?: string; requisicoes?: number };
          const ep = (endpoints ?? []).find((e) => e.id === x.endpoint_id);
          const day = x.req_day_date === t.day ? x.req_day : 0, month = x.req_month === t.month ? x.req_month_count : 0;
          return (
            <div key={x.id} className="flex flex-col gap-3 border-t border-line pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone={x.status === "ativo" ? "ok" : "bad"}>{x.status === "ativo" ? "Ligado" : "Desligado"}</Pill>
                <span className="text-xs text-muted">dívidas com vencimento a partir de {x.start_date.split("-").reverse().join("/")} · leitura diária às {x.run_hour}h · requisições: {day}/{dayCapFor(!!x.mirror_loaded)} hoje, {month}/{MONTH_CAP} no mês{!x.mirror_loaded && " · primeira importação dos alunos em andamento (de madrugada, das 2h30 às 5h)"}</span>
              </div>
              {x.status !== "ativo" && x.off_reason && <Notice tone="bad">{x.off_reason}</Notice>}
              {x.status === "ativo" && x.last_error && <p className="text-xs text-warn">Última tentativa: {x.last_error}</p>}
              <p className="text-sm">{x.last_ok_at ? <>Última leitura em {when(x.last_ok_at)}: {res.novos ?? 0} {plural(res.novos ?? 0, "dívida nova", "dívidas novas")} na lista, {res.sem_celular ?? 0} sem celular, {res.pagos ?? 0} {plural(res.pagos ?? 0, "paga", "pagas")}, {res.espelho ?? 0} {plural(res.espelho ?? 0, "aluno atualizado", "alunos atualizados")}, {res.contatos ?? 0} {plural(res.contatos ?? 0, "contato novo ou ligado", "contatos novos ou ligados")}.{(res.ausencias ?? 0) > 0 && <> {res.ausencias} {plural(res.ausencias ?? 0, "aluno ausente", "alunos ausentes")} na fila de “Ativos sem passagem”.</>}{(res.ausencias_sem_contato ?? 0) > 0 && <> {res.ausencias_sem_contato} {plural(res.ausencias_sem_contato ?? 0, "ausente nunca escreveu", "ausentes nunca escreveram")} para a academia e {plural(res.ausencias_sem_contato ?? 0, "ficou", "ficaram")} de fora.</>}{res.maquina === "desligada" && <> A máquina <Link href={`/c/${slug}/maquinas`} className="text-accent hover:underline">Cobrança recusada (EVO)</Link> está desligada: ninguém novo entra na lista.</>}</> : "Nenhuma leitura completa ainda."}</p>
              <div className="flex flex-wrap gap-2">
                <form action={testEvoConnection}>{hidden}<input type="hidden" name="id" value={x.id} /><button className={ghostButtonClass}>Testar conexão (1 requisição)</button></form>
                {x.status !== "ativo" && <form action={reenableEvo}>{hidden}<input type="hidden" name="id" value={x.id} /><button className={buttonClass}>Religar</button></form>}
              </div>
              <details className="text-sm"><summary className="cursor-pointer text-xs text-muted">Trocar o DNS e o token</summary>
                <form action={saveEvoToken} className="mt-2 flex flex-col gap-2" autoComplete="off">{hidden}<input type="hidden" name="id" value={x.id} />
                  <input name="dns" required maxLength={80} placeholder="DNS" className={inputClass} autoComplete="off" />
                  <input name="token" type="password" required maxLength={200} placeholder="Token" className={inputClass} autoComplete="new-password" />
                  <div><button className={ghostButtonClass}>Salvar DNS e token</button></div>
                </form>
              </details>
              {ep && (
                <form action={setLinkDomains} className="flex flex-col gap-2">
                  {hidden}<input type="hidden" name="id" value={ep.id} />
                  <label className="flex flex-col gap-1 text-xs text-muted">Domínios permitidos nos links de pagamento (um por linha)
                    <textarea name="domains" rows={2} defaultValue={(ep.link_domains ?? []).join("\n")} className={inputClass} />
                  </label>
                  <div><button className={ghostButtonClass}>Salvar domínios</button></div>
                </form>
              )}
              {ep && <form action={deleteIntegration} className="border-t border-line pt-3">{hidden}<input type="hidden" name="id" value={ep.id} /><button className="text-xs text-muted hover:text-bad">Desligar e remover o conector, o DNS, o token e os avisos que vieram do EVO</button></form>}
            </div>
          );
        })}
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
        <p className="text-xs text-muted">Tipos: <code>cobranca.falhou</code> (o contato entra na lista de Máquinas &gt; Cobranças), <code>cobranca.paga</code> (o contato sai da lista), <code>checkout.abandonado</code>, <code>aviso.personalizado</code>. Se o telefone não for de um contato da empresa, o aviso é registrado como “Contato desconhecido” e nada é enviado.</p>
      </Card>
    </div>
  );
}
