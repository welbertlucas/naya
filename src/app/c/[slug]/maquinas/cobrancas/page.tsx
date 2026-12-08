import Link from "next/link";
import { saveChargeText, setItemIncluded } from "./actions";
import { Card, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms, realPerms } from "@/lib/data";
import { loadChargeList } from "@/lib/dispatch-data";
import { CHARGE_EXAMPLE, CHARGE_VARS, checkChargeText, renderCharge, TEXT_MAX } from "@/lib/dispatch-rules";
import { plural } from "@/lib/format";

const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

// Cobranças (docs/DESENHO_DISPARO_COBRANCA.md, parte 2a): os avisos de cobrança do sistema do negócio viram uma lista para o dono revisar. NADA é enviado nesta etapa.
export default async function Charges({ params, searchParams }: PageProps<"/c/[slug]/maquinas/cobrancas">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "campanhas")) return null; // o layout já mostra "sem acesso"
  const owner = (await realPerms(client.id)).includes("*");
  const data = await loadChargeList(client);
  const hidden = <input type="hidden" name="slug" value={slug} />;
  if (!data.available) return <div className="flex flex-col gap-5"><Notice message={aviso} /><Card title="Cobranças"><p className="text-sm text-muted">As cobranças ainda não estão disponíveis neste ambiente. Elas aparecem aqui assim que forem liberadas.</p></Card></div>;
  const preview = renderCharge(data.body, { ...CHARGE_EXAMPLE, empresa: client.name }).text;
  const check = checkChargeText(data.body);
  const warnings = check.ok ? check.warnings : [];

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm"><Link href={`/c/${slug}/maquinas`} className="text-accent hover:underline">← Máquinas</Link></p>
      <Notice message={aviso} />
      <Notice tone="warn">Nesta etapa a Naya só <strong>monta a lista</strong> com os avisos de cobrança do sistema do seu negócio, para você revisar. <strong>Nenhuma mensagem é enviada.</strong> O envio, sempre com a sua aprovação, vem na próxima etapa.</Notice>

      <Card title="Mensagem da cobrança" note={data.saved ? `salva em ${when(data.textUpdatedAt!)}` : "sugestão da Naya, ainda não salva"}>
        <p className="text-sm text-muted">É sempre este texto que sai, preenchido com os dados que o sistema do seu negócio mandou. A IA não muda a mensagem. Se a pessoa responder, a conversa segue com a Naya, e assuntos de valor, desconto ou negociação vão para a sua equipe.</p>
        {owner ? (
          <form action={saveChargeText} className="flex flex-col gap-2">
            {hidden}
            <textarea name="body" rows={5} maxLength={TEXT_MAX} defaultValue={data.body} className={inputClass} aria-label="Texto da mensagem de cobrança" />
            <div><button className={buttonClass}>Salvar mensagem</button></div>
          </form>
        ) : <p className="whitespace-pre-wrap rounded-lg bg-ground p-3 text-sm">{data.body}</p>}
        <p className="text-xs text-muted">Variáveis: {CHARGE_VARS.map((v) => <span key={v.key} className="mr-2"><code>{`{${v.key}}`}</code> {v.label.toLowerCase()}</span>)}</p>
        {!check.ok && <Notice tone="bad">{data.saved ? "A mensagem salva precisa de correção" : "A mensagem precisa de correção"}: {check.error} Enquanto isso, ninguém da lista receberia.</Notice>}
        {warnings.map((w) => <p key={w} className="text-xs text-warn">{w}</p>)}
        <div className="flex flex-col gap-1"><span className="text-xs text-muted">Como fica (com dados de exemplo)</span><p className="whitespace-pre-wrap rounded-lg border border-line p-3 text-sm">{preview}</p></div>
        {!owner && <p className="text-xs text-muted">Só o dono da conta pode mudar a mensagem e a lista.</p>}
      </Card>

      <Card title="Lista em aberto" note={data.entries.length ? `${data.ready} receberiam · ${data.out} fora da lista` : "vazia"}>
        {data.domains.length === 0 && <Notice tone="warn">Nenhum domínio de link de pagamento cadastrado. Sem ele, nenhum link pode ser enviado. Cadastre em <Link href={`/c/${slug}/configuracoes/integracoes`} className="underline">Configurações &gt; Integrações</Link>.</Notice>}
        {data.entries.length === 0 ? <p className="text-sm text-muted">Nenhum aviso de cobrança ainda. Quando o sistema do seu negócio avisar que uma cobrança falhou, o contato aparece aqui.</p> : (
          <ul className="flex flex-col divide-y divide-line text-sm">
            {data.entries.map((e) => (
              <li key={e.id} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="font-medium">{e.name}</strong>
                  {e.phoneTail && <span className="text-xs text-muted">telefone final {e.phoneTail}</span>}
                  {e.eligibility.ok ? <Pill tone="ok">Receberia</Pill> : <Pill tone="warn">Fora: {e.eligibility.reason}</Pill>}
                  {e.eventsCount > 1 && <Pill tone="muted">{e.eventsCount} avisos</Pill>}
                  {e.evo?.openDebts && e.evo.openDebts > 1 ? <Pill tone="muted">{e.evo.openDebts} débitos em aberto no EVO</Pill> : null}
                  {owner && e.evo && (e.evo.attempts !== null || e.evo.reason) && <span className="text-xs text-muted">EVO: {e.evo.attempts !== null ? `${e.evo.attempts} ${plural(e.evo.attempts, "tentativa", "tentativas")} de cobrança` : ""}{e.evo.attempts !== null && e.evo.reason ? ", " : ""}{e.evo.reason ?? ""}</span>}
                  {e.evo?.fallbackLink && <span className="text-xs text-warn">link de reserva (o EVO não mandou o link desta cobrança)</span>}
                  <span className="text-xs text-muted">último aviso em {when(e.updatedAt)}</span>
                  {owner && (e.status === "incluido" || e.status === "removido_pelo_dono") && (
                    <form action={setItemIncluded} className="ml-auto">{hidden}<input type="hidden" name="id" value={e.id} /><input type="hidden" name="include" value={e.status === "incluido" ? "nao" : "sim"} />
                      <button className={ghostButtonClass}>{e.status === "incluido" ? "Tirar da lista" : "Devolver à lista"}</button></form>
                  )}
                </div>
                <details className="text-xs text-muted"><summary className="cursor-pointer">Ver a mensagem</summary><p className="mt-1 whitespace-pre-wrap rounded-lg bg-ground p-2 text-sm text-ink">{e.message}</p></details>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {data.unknown.length > 0 && (
        <Card title="Avisos sem contato" note="o número ou e-mail não é de nenhum contato da empresa: a Naya não manda mensagem">
          <ul className="flex flex-col divide-y divide-line text-sm">
            {data.unknown.map((u) => <li key={u.id} className="flex gap-2 py-2"><span className="tabular-nums text-xs text-muted">{when(u.received_at)}</span><span>{u.phone_tail ? `telefone final ${u.phone_tail}` : "sem telefone (veio por e-mail)"}</span></li>)}
          </ul>
        </Card>
      )}
    </div>
  );
}
