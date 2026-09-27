import { saveAi } from "../actions";
import { Card, Field, Notice, buttonClass, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

const OPTIONS = [
  { key: "sistema", label: "Só o sistema (sem custo)", note: "Responde pelas perguntas frequentes e pelo catálogo. O que não souber vai para a equipe." },
  { key: "google", label: "Gemini (Google)", note: "Tem cota grátis para testes. Bom custo para respostas simples." },
  { key: "anthropic", label: "Claude (Anthropic)", note: "Muito bom para seguir regras e o jeito de falar da empresa." },
  { key: "openai", label: "ChatGPT (OpenAI)", note: "Conversa natural e transcrição de áudio barata." },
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

  return (
    <form action={saveAi} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="keep_key" value={ai?.own_key ? "1" : "0"} />
      <Notice message={aviso} />
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card title="Quem escreve as respostas">
          <fieldset className="flex flex-col gap-2">
            {OPTIONS.map((o) => (
              <label key={o.key} className="flex gap-3 rounded-lg border border-line p-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                <input type="radio" name="chat_provider" value={o.key} defaultChecked={(ai?.chat_provider ?? "sistema") === o.key} className="mt-1" />
                <span><b className="block">{o.label}</b><span className="text-muted">{o.note}</span></span>
              </label>
            ))}
          </fieldset>
          <Field label="Modelo (deixe vazio para usar o modelo pequeno e barato do provedor)"><input name="chat_model" defaultValue={ai?.chat_model ?? ""} className={inputClass} /></Field>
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
    </form>
  );
}
