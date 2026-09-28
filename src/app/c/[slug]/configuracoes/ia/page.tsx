import { saveAi } from "../actions";
import { AiConnectGuide } from "@/components/ai-connect-guide";
import { Card, Field, Notice, buttonClass, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { MENU_OPTIONS } from "@/lib/reply";
import { createClient } from "@/lib/supabase/server";

const OPTIONS = [
  { key: "sistema", label: "Só o sistema (sem custo)", note: "Responde pelas perguntas frequentes e pelo catálogo. O que não souber vai para a equipe." },
  { key: "openai", label: "ChatGPT (OpenAI)", note: "Conversa natural e barata. Modelo padrão: gpt-6-luna (cerca de US$ 0,0005 por resposta)." },
  { key: "google", label: "Gemini (Google) · em breve", note: "Tem cota grátis para testes. Bom custo para respostas simples.", soon: true },
  { key: "anthropic", label: "Claude (Anthropic) · em breve", note: "Muito bom para seguir regras e o jeito de falar da empresa.", soon: true },
];

export default async function AiSettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/ia">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [{ data: ai }, { data: spend }, { data: c }] = await Promise.all([
    supabase.from("ai_settings").select("*").eq("client_id", client.id).maybeSingle(),
    supabase.rpc("ai_spend_today", { target: client.id }),
    supabase.from("clients").select("daily_ai_budget_cents").eq("id", client.id).maybeSingle(),
  ]);
  const today = (spend ?? { cost_micros: 0, calls: 0 }) as { cost_micros: number; calls: number };
  const budget = (c?.daily_ai_budget_cents ?? 200) / 100;
  const connected = (ai?.chat_provider ?? "sistema") !== "sistema" && !!ai?.own_key;

  return (
    <form action={saveAi} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="keep_key" value={ai?.own_key ? "1" : "0"} />
      <Notice message={aviso} />
      {!connected && <AiConnectGuide connected={false} />}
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
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Idiomas que a Naya atende</span>
            <div className="flex flex-wrap gap-2">
              <label className="flex items-center gap-1.5 rounded-lg border border-accent bg-accent-soft px-2.5 py-1.5 text-sm"><input type="checkbox" checked disabled /> Português</label>
              {[["en", "Inglês"], ["es", "Espanhol"]].map(([k, v]) => (
                <label key={k} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-sm has-[:checked]:border-accent">
                  <input type="checkbox" name="languages" value={k} defaultChecked={((ai?.languages as string[] | null) ?? ["pt"]).includes(k)} />{v}
                </label>
              ))}
            </div>
            <span className="text-xs text-muted">Quando o cliente escreve em inglês ou espanhol, a IA responde no idioma dele usando o Cérebro. Sem IA ligada, a Naya responde pelo Cérebro com as informações em português, avisando no idioma do cliente.</span>
          </div>
          <Field label="Mensagem de boas-vindas do menu (opcional)"><input name="menu_greeting" defaultValue={ai?.menu_greeting ?? ""} maxLength={300} placeholder="Oi! Eu sou a Naya, do Studio Exemplo. Como posso ajudar?" className={inputClass} /></Field>
        </div>
      </Card>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card title="Quem escreve as respostas">
          <fieldset className="flex flex-col gap-2">
            {OPTIONS.map((o) => (
              <label key={o.key} className="flex gap-3 rounded-lg border border-line p-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                <input type="radio" name="chat_provider" value={o.key} disabled={"soon" in o} defaultChecked={(ai?.chat_provider ?? "sistema") === o.key} className="mt-1" />
                <span><b className="block">{o.label}</b><span className="text-muted">{o.note}</span></span>
              </label>
            ))}
          </fieldset>
          <Field label="Modelo (deixe vazio para usar o modelo pequeno e barato do provedor)"><input name="chat_model" defaultValue={ai?.chat_model ?? ""} placeholder="gpt-6-luna" className={inputClass} /></Field>
          <Field label={ai?.own_key ? "Chave da API (já tem uma salva; preencha só para trocar)" : "Chave da API do provedor escolhido"}>
            <input name="api_key" type="password" autoComplete="off" placeholder={ai?.own_key ? "•••• salva" : "Cole a chave aqui"} className={inputClass} />
          </Field>
          <p className="text-xs text-muted">A chave fica criptografada e nunca aparece na tela de novo. Em breve, a IA também poderá vir incluída no plano, sem precisar de chave.</p>
        </Card>

        <div className="flex flex-col gap-4">
          <Card title="Limite de gasto por dia" note="protege contra surpresas na conta">
            <Field label="Teto diário (em dólares)"><input name="budget" inputMode="decimal" defaultValue={budget.toFixed(2).replace(".", ",")} className={inputClass} /></Field>
            <p className="text-sm text-muted">Hoje: {today.calls} respostas, US$ {(today.cost_micros / 1_000_000).toFixed(2).replace(".", ",")} de US$ {budget.toFixed(2).replace(".", ",")}. Ao chegar no teto, a Naya passa a responder só pelas perguntas frequentes e avisa você.</p>
          </Card>
          <Card title="Modo sugestão">
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="suggestion_mode" defaultChecked={ai?.suggestion_mode ?? true} className="mt-1" /> <span>Nas primeiras semanas, a IA sugere a resposta e a equipe aprova com um toque antes de enviar. Bom para ganhar confiança e ensinar a Naya.</span></label>
          </Card>
        </div>
      </div>
      <div><button className={buttonClass}>Salvar inteligência artificial</button></div>
      {connected && <AiConnectGuide connected />}
    </form>
  );
}
