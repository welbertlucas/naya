import { saveAi } from "../actions";
import { AiConnectGuide } from "@/components/ai-connect-guide";
import { VoicePreviewButton } from "@/components/voice-preview-button";
import { Card, ChatIcon, ExternalLinkIcon, Field, Notice, Pill, buttonClass, inputClass } from "@/components/ui";
import { aiKeys } from "@/lib/ai";
import { AI_PROVIDERS, type AiProvider, DEFAULT_MODEL, PROVIDER_LABEL } from "@/lib/ai-prompt";
import { maskSecret } from "@/lib/secrets";
import { speechConfigured } from "@/lib/speech";
import { TRANSLATE_MONTHLY_CAP, translationUsedThisMonth, translatorConfigured } from "@/lib/translate";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

const NOTES: Record<AiProvider, string> = {
  openai: "Conversa natural e barata. Cerca de US$ 0,0005 por resposta.",
  anthropic: "Muito bom para seguir regras e o jeito de falar da empresa. Cerca de US$ 0,003 por resposta.",
  google: "Tem cota grátis para testes. Cerca de US$ 0,002 por resposta.",
};
// Conta de cada IA onde a empresa gera a própria chave da API (mesmos endereços do passo a passo abaixo).
const ACCOUNT_URL: Record<AiProvider, string> = {
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://platform.claude.com",
  google: "https://aistudio.google.com/apikey",
};
// App de chat de cada IA (conversar direto, não gerar chave).
const CHAT_URL: Record<AiProvider, string> = {
  openai: "https://chatgpt.com",
  anthropic: "https://claude.ai",
  google: "https://gemini.google.com",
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
  const saved = new Map(keys.map((k) => [k.name, maskSecret(k.value_enc)]));
  const main = ai?.chat_provider ?? "sistema";
  const fallback = (ai?.fallback as string[] | null) ?? [];
  const models = (ai?.provider_models as Record<string, string> | null) ?? {};
  const today = (spend ?? { cost_micros: 0, calls: 0 }) as { cost_micros: number; calls: number };
  const budget = (c?.daily_ai_budget_cents ?? 200) / 100;

  return (
    <>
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
        <div className="mt-4 flex flex-col gap-2 border-t border-line pt-4">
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
          <p className="text-xs text-muted">O menu com números (quando o Cérebro não acha a resposta) agora fica em Configurações → Conversas.</p>
        </div>
      </Card>
      <Card title="Inteligências artificiais conectadas" note="conecte quantas quiser: a principal responde e as outras entram se ela falhar">
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-3 rounded-lg border border-line px-3 py-2 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
            <input type="radio" name="chat_provider" value="sistema" defaultChecked={main === "sistema"} />
            <span><b>Só o sistema (sem custo)</b> <span className="text-muted">— responde pelo Cérebro, pelo catálogo e pelo menu; o que não souber vai para a equipe</span></span>
          </label>
          {AI_PROVIDERS.map((p) => (
            <details key={p} open={main === p} className="relative rounded-lg border border-line p-2.5 has-[input[name=chat_provider]:checked]:border-accent has-[input[name=chat_provider]:checked]:bg-accent-soft">
              <summary className="flex flex-wrap items-center gap-2 pr-32 text-sm cursor-pointer">
                <label className="flex items-center gap-2 font-semibold"><input type="radio" name="chat_provider" value={p} defaultChecked={main === p} /> {PROVIDER_LABEL[p]}</label>
                {saved.has(p) ? <Pill tone="ok">chave salva {saved.get(p)}</Pill> : <Pill>sem chave</Pill>}
                {main === p && <Pill tone="brand">principal</Pill>}
                {main !== p && fallback.includes(p) && <Pill tone="warn">plano B</Pill>}
                <span className="text-xs text-muted">{NOTES[p]}</span>
              </summary>
              {/* Fora do <summary> de propósito: clicar aqui abre a conta/chat, sem abrir/fechar o quadro. */}
              <div className="absolute right-2.5 top-2.5 flex items-center gap-3 text-xs">
                <a href={CHAT_URL[p]} target="_blank" rel="noreferrer" title="Abrir o chat da IA" aria-label="Abrir o chat da IA"
                  className="flex items-center gap-1 text-accent hover:underline">
                  <ChatIcon /> Chat
                </a>
                <a href={ACCOUNT_URL[p]} target="_blank" rel="noreferrer" title="Abrir a conta" aria-label="Abrir a conta"
                  className="flex items-center gap-1 text-accent hover:underline">
                  <ExternalLinkIcon /> Conta
                </a>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                <Field label={saved.has(p) ? "Chave da API (preencha só para trocar)" : "Chave da API"}>
                  <input name={`key_${p}`} type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" placeholder={saved.has(p) ? "•••• salva" : "Cole a chave aqui"} className={inputClass} />
                </Field>
                <Field label="Modelo (vazio = o pequeno e barato)"><input name={`model_${p}`} autoComplete="off" defaultValue={models[p] ?? ""} placeholder={DEFAULT_MODEL[p]} className={inputClass} /></Field>
              </div>
              <div className="mt-2 flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" name="fallback" value={p} defaultChecked={fallback.includes(p)} /> Plano B: usar se a principal falhar</label>
                {saved.has(p) && <label className="flex items-center gap-2 text-bad"><input type="checkbox" name={`remove_${p}`} /> Remover a chave</label>}
              </div>
            </details>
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
            <p className="text-xs text-muted">{speechConfigured() ? "Voz da Naya: ligada (feminina)." : "Voz da Naya: ainda não configurada pela equipe Naya. Enquanto isso, as respostas vão só por escrito."}</p>
            {speechConfigured() && <VoicePreviewButton slug={slug} />}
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
