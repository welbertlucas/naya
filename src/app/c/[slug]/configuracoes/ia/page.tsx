import { deleteMenuItem, saveAi, saveMenuItem } from "../actions";
import { AiConnectGuide } from "@/components/ai-connect-guide";
import { Card, Field, Notice, Pill, buttonClass, inputClass } from "@/components/ui";
import { aiKeys } from "@/lib/ai";
import { AI_PROVIDERS, type AiProvider, DEFAULT_MODEL, PROVIDER_LABEL } from "@/lib/ai-prompt";
import { maskSecret } from "@/lib/secrets";
import { speechConfigured } from "@/lib/speech";
import { TRANSLATE_MONTHLY_CAP, translationUsedThisMonth, translatorConfigured } from "@/lib/translate";
import { getClientBySlug } from "@/lib/data";
import { MENU_OPTIONS } from "@/lib/reply";
import { createClient } from "@/lib/supabase/server";

const NOTES: Record<AiProvider, string> = {
  openai: "Conversa natural e barata. Cerca de US$ 0,0005 por resposta.",
  anthropic: "Muito bom para seguir regras e o jeito de falar da empresa. Cerca de US$ 0,003 por resposta.",
  google: "Tem cota grátis para testes. Cerca de US$ 0,002 por resposta.",
};

export default async function AiSettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/ia">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [{ data: ai }, { data: spend }, { data: c }, keys, translated] = await Promise.all([
    supabase.from("ai_settings").select("*").eq("client_id", client.id).maybeSingle(),
    supabase.rpc("ai_spend_today", { target: client.id }),
    supabase.from("clients").select("daily_ai_budget_cents").eq("id", client.id).maybeSingle(),
    aiKeys(client.id),
    translatorConfigured() ? translationUsedThisMonth() : Promise.resolve(0),
  ]);
  const { data: items } = await supabase.from("menu_items").select("id, label, answer").eq("client_id", client.id).order("sort").order("created_at");
  const saved = new Map(keys.map((k) => [k.name, maskSecret(k.value_enc)]));
  const main = ai?.chat_provider ?? "sistema";
  const fallback = (ai?.fallback as string[] | null) ?? [];
  const models = (ai?.provider_models as Record<string, string> | null) ?? {};
  const today = (spend ?? { cost_micros: 0, calls: 0 }) as { cost_micros: number; calls: number };
  const budget = (c?.daily_ai_budget_cents ?? 200) / 100;

  return (
    <>
    <form id="menu-novo" action={saveMenuItem}><input type="hidden" name="slug" value={slug} /></form>
    {(items ?? []).map((m) => (
      <span key={m.id} hidden>
        <form id={`menu-${m.id}`} action={saveMenuItem}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={m.id} /></form>
        <form id={`menu-del-${m.id}`} action={deleteMenuItem}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={m.id} /></form>
      </span>
    ))}
    <form action={saveAi} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      <Notice message={aviso} />
      <Card title="Ordem das respostas" note="teste no Cérebro da IA → Simulador">
        <fieldset className="grid grid-cols-1 gap-2 lg:grid-cols-2">
          {[
            { key: "cerebro_primeiro", label: "Cérebro primeiro, depois menu, IA só se precisar (recomendado)", note: "Preço, horário, endereço, pagamento e perguntas cadastradas saem direto do Cérebro, sem custo. Se não achar, mostra o menu com números. A IA só entra se ainda assim o cliente não encontrar o que procura." },
            { key: "ia_primeiro", label: "A IA conversa sempre (usando o Cérebro)", note: "Conversa mais natural, com custo em toda resposta. O menu aparece só se a IA estiver fora do ar ou chegar no teto de gasto." },
          ].map((o) => (
            <label key={o.key} className="flex gap-3 rounded-lg border border-line p-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
              <input type="radio" name="reply_mode" value={o.key} defaultChecked={(ai?.reply_mode ?? "cerebro_primeiro") === o.key} className="mt-1" />
              <span><b className="block">{o.label}</b><span className="text-muted">{o.note}</span></span>
            </label>
          ))}
        </fieldset>
        <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="menu_enabled" defaultChecked={ai?.menu_enabled ?? true} /> Usar o menu com números</label>
          <div className="flex flex-wrap gap-2">
            {Object.entries(MENU_OPTIONS).map(([k, v]) => (
              <label key={k} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-sm has-[:checked]:border-accent">
                <input type="checkbox" name="menu_options" value={k} defaultChecked={((ai?.menu_options as string[] | null) ?? Object.keys(MENU_OPTIONS)).includes(k)} />{v}
              </label>
            ))}
          </div>
          {/* Opções próprias: cada uma com o próprio formulário (atributo "form"), salvas na hora. */}
          <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
            <span className="text-sm font-medium">Opções próprias do menu</span>
            <span className="text-xs text-muted">Crie opções com o texto que a Naya responde quando o cliente escolher o número (ex.: “Planos da academia”). Aparecem depois das opções acima.</span>
            {(items ?? []).map((m) => (
              <div key={m.id} className="flex flex-col gap-1.5 border-t border-line pt-2 sm:flex-row sm:items-start">
                <input form={`menu-${m.id}`} name="label" defaultValue={m.label} maxLength={60} required autoComplete="off" className={`${inputClass} sm:w-48`} />
                <textarea form={`menu-${m.id}`} name="answer" defaultValue={m.answer} maxLength={2000} required rows={2} className={`${inputClass} flex-1`} />
                <span className="flex gap-2">
                  <button form={`menu-${m.id}`} className="rounded-lg border border-line px-3 py-2 text-xs hover:bg-ground">Salvar</button>
                  <button form={`menu-del-${m.id}`} className="rounded-lg px-2 py-2 text-xs text-muted hover:text-bad">Remover</button>
                </span>
              </div>
            ))}
            <div className="flex flex-col gap-1.5 border-t border-line pt-2 sm:flex-row sm:items-start">
              <input form="menu-novo" name="label" maxLength={60} placeholder="Nome da opção" autoComplete="off" className={`${inputClass} sm:w-48`} />
              <textarea form="menu-novo" name="answer" maxLength={2000} rows={2} placeholder="O que a Naya responde quando o cliente escolher esta opção" className={`${inputClass} flex-1`} />
              <button form="menu-novo" className="rounded-lg bg-accent px-3 py-2 text-xs font-medium text-white">Adicionar opção</button>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Idiomas que a Naya atende</span>
            <div className="flex flex-wrap gap-2">
              <label className="flex items-center gap-1.5 rounded-lg border border-accent bg-accent-soft px-2.5 py-1.5 text-sm"><input type="checkbox" checked disabled /> Português</label>
              {[["en", "Inglês"], ["es", "Espanhol"], ["outros", "Outros idiomas (tradução automática)"]].map(([k, v]) => (
                <label key={k} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-sm has-[:checked]:border-accent">
                  <input type="checkbox" name="languages" value={k} defaultChecked={((ai?.languages as string[] | null) ?? ["pt"]).includes(k)} />{v}
                </label>
              ))}
            </div>
            <span className="text-xs text-muted">Quando o cliente escreve em outro idioma, a IA responde no idioma dele usando o Cérebro. Sem IA, a tradução automática passa a pergunta para o português, responde pelo Cérebro e traduz a resposta de volta, sem gastar crédito de IA.</span>
            <span className="text-xs text-muted">
              {translatorConfigured()
                ? <>Tradução automática: <b className="text-ok">ligada</b> (Microsoft Translator). Usado este mês, somando todas as empresas da Naya: {Math.round(translated / 1000).toLocaleString("pt-BR")} mil de {(TRANSLATE_MONTHLY_CAP / 1_000_000).toLocaleString("pt-BR")} milhão de caracteres.</>
                : <>Tradução automática: <b>desligada</b>. Sem ela, a Naya responde pelo Cérebro com as informações em português, avisando no idioma do cliente.</>}
            </span>
          </div>
          <Field label="Mensagem de boas-vindas do menu (opcional)"><input name="menu_greeting" autoComplete="off" data-1p-ignore data-lpignore="true" defaultValue={ai?.menu_greeting ?? ""} maxLength={300} placeholder="Oi! Eu sou a Naya, do Studio Exemplo. Como posso ajudar?" className={inputClass} /></Field>
        </div>
      </Card>
      <Card title="Inteligências artificiais conectadas" note="conecte quantas quiser: a principal responde e as outras entram se ela falhar">
        <div className="flex flex-col gap-3">
          <label className="flex gap-3 rounded-lg border border-line p-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
            <input type="radio" name="chat_provider" value="sistema" defaultChecked={main === "sistema"} className="mt-1" />
            <span><b className="block">Só o sistema (sem custo)</b><span className="text-muted">Responde pelo Cérebro, pelo catálogo e pelo menu. O que não souber vai para a equipe. As chaves salvas ficam guardadas.</span></span>
          </label>
          {AI_PROVIDERS.map((p) => (
            <div key={p} className="flex flex-col gap-3 rounded-lg border border-line p-3 has-[input[name=chat_provider]:checked]:border-accent has-[input[name=chat_provider]:checked]:bg-accent-soft">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <label className="flex items-center gap-2 font-semibold"><input type="radio" name="chat_provider" value={p} defaultChecked={main === p} /> {PROVIDER_LABEL[p]}</label>
                {saved.has(p) ? <Pill tone="ok">chave salva {saved.get(p)}</Pill> : <Pill>sem chave</Pill>}
                {main === p && <Pill tone="brand">principal</Pill>}
                {main !== p && fallback.includes(p) && <Pill tone="warn">plano B</Pill>}
              </div>
              <p className="-mt-1 text-xs text-muted">{NOTES[p]}</p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                <Field label={saved.has(p) ? "Chave da API (preencha só para trocar)" : "Chave da API"}>
                  <input name={`key_${p}`} type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" placeholder={saved.has(p) ? "•••• salva" : "Cole a chave aqui"} className={inputClass} />
                </Field>
                <Field label="Modelo (vazio = o pequeno e barato)"><input name={`model_${p}`} autoComplete="off" defaultValue={models[p] ?? ""} placeholder={DEFAULT_MODEL[p]} className={inputClass} /></Field>
              </div>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" name="fallback" value={p} defaultChecked={fallback.includes(p)} /> Plano B: usar se a principal falhar</label>
                {saved.has(p) && <label className="flex items-center gap-2 text-bad"><input type="checkbox" name={`remove_${p}`} /> Remover a chave</label>}
              </div>
            </div>
          ))}
          <p className="text-xs text-muted">Marque uma como <b>principal</b>. As marcadas como <b>plano B</b> respondem, nesta ordem, quando a principal está sem crédito, fora do ar ou com a chave vencida. As chaves ficam criptografadas e nunca aparecem na tela de novo.</p>
        </div>
      </Card>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <Card title="Limite de gasto por dia" note="protege contra surpresas na conta">
            <Field label="Teto diário (em dólares)"><input name="budget" inputMode="decimal" defaultValue={budget.toFixed(2).replace(".", ",")} className={inputClass} /></Field>
            <p className="text-sm text-muted">Hoje: {today.calls} respostas, US$ {(today.cost_micros / 1_000_000).toFixed(2).replace(".", ",")} de US$ {budget.toFixed(2).replace(".", ",")}. O teto vale para todas as IAs juntas. Ao chegar nele, a Naya passa a responder só pelo Cérebro e avisa você.</p>
          </Card>
          <Card title="IA na barra “Peça para a Naya”" note="a barra de pedidos no topo do painel">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="assistant_ai" defaultChecked={ai?.assistant_ai ?? false} className="mt-1" />
              <span>
                <b className="block">Usar a IA quando a Naya não entender o pedido</b>
                <span className="text-muted">Pedidos comuns (“agenda de amanhã”, “resumo da semana”) continuam sem IA e sem custo. A IA entra só no resto, consultando o sistema, e usa as IAs conectadas acima (principal e plano B). Agendar e desmarcar pela IA sempre pedem um clique em Confirmar. Desligado: nenhum pedido da barra gasta crédito.</span>
              </span>
            </label>
          </Card>
          <Card title="Sugestões do relatório escritas pela IA" note="último slide dos relatórios">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="report_ai" defaultChecked={ai?.report_ai ?? false} className="mt-1" />
              <span>
                <b className="block">A IA escreve as “Sugestões do Cérebro da IA”</b>
                <span className="text-muted">Ela usa os números do período (sempre calculados pelo sistema) e o que está no Cérebro para dar sugestões mais específicas para a sua empresa. Custa menos de US$ 0,01 por relatório. Desligado ou se a IA falhar, as sugestões saem pelas regras do sistema, sem custo.</span>
              </span>
            </label>
          </Card>
          <Card title="Responder em áudio" note="só quando o cliente pedir">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="voice_reply" defaultChecked={ai?.voice_reply ?? false} className="mt-1" />
              <span>
                <b className="block">A Naya manda mensagem de voz quando o cliente pedir</b>
                <span className="text-muted">Por padrão ela sempre responde por escrito, mesmo quando o cliente manda áudio. Só responde em voz se ele pedir — digitando ou falando (&quot;manda em áudio&quot;, &quot;responde falando&quot;). O texto vai junto, na legenda. A voz fala no idioma do cliente. Grátis dentro da cota da Naya.</span>
              </span>
            </label>
            <Field label="Voz"><select name="voice_gender" defaultValue={ai?.voice_gender ?? "feminina"} className={inputClass}><option value="feminina">Feminina</option><option value="masculina">Masculina</option></select></Field>
            <p className="text-xs text-muted">{speechConfigured() ? "Voz da Naya: ligada." : "Voz da Naya: ainda não configurada pela equipe Naya. Enquanto isso, as respostas vão só por escrito."}</p>
          </Card>
          <Card title="Modo sugestão">
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="suggestion_mode" defaultChecked={ai?.suggestion_mode ?? true} className="mt-1" /> <span>Nas primeiras semanas, a IA sugere a resposta e a equipe aprova com um toque antes de enviar. Bom para ganhar confiança e ensinar a Naya.</span></label>
          </Card>
      </div>
      <div><button className={buttonClass}>Salvar inteligência artificial</button></div>
      <AiConnectGuide />
    </form>
    </>
  );
}
