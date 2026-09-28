import { Card } from "@/components/ui";

// Passo a passo para o cliente conectar a própria IA (chave da API) em Configurações → IA.

const link = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent underline">{text}</a>;

const GUIDES = [
  {
    key: "openai", title: "ChatGPT (OpenAI)",
    steps: [
      <>Entre em {link("https://platform.openai.com/signup", "platform.openai.com")} e crie a conta ou faça login (pode ser com a conta Google). É a área para empresas da OpenAI, diferente do site do ChatGPT.</>,
      <>Clique em {link("https://platform.openai.com/settings/organization/billing/overview", "Settings → Billing")} e em <b>Add payment details</b>. Cadastre um cartão e coloque <b>US$ 5</b> de crédito. Deixe <b>Auto recharge</b> desligado para nunca ser cobrado sem saber.</>,
      <>
        Vá em {link("https://platform.openai.com/api-keys", "API keys")} e clique em <b>Create new secret key</b>. Preencha:
        <ul className="mt-1 list-disc pl-5">
          <li><b>Owned by:</b> deixe <b>You</b> (ou <b>Service account</b>, se várias pessoas da empresa usam a conta da OpenAI: assim a chave não para se alguém sair).</li>
          <li><b>Name:</b> <code>Naya</code></li>
          <li><b>Project:</b> deixe <b>Default project</b>.</li>
          <li><b>Expiração:</b> escolha <b>sem validade</b> ou o prazo mais longo. Quando a chave vence, a Naya volta a responder só pelo Cérebro até você colar uma nova.</li>
          <li><b>Permissions:</b> deixe <b>All</b>.</li>
        </ul>
        Clique em <b>Create secret key</b> (o botão só acende depois de escolher a expiração).
      </>,
      <>Clique em <b>Copy</b>. A chave começa com <code>sk-</code> e só aparece uma vez: se perder, é só criar outra.</>,
      <>Volte aqui e, no quadro <b>ChatGPT (OpenAI)</b>, cole a chave em <b>Chave da API</b>, deixe <b>Modelo</b> vazio, marque-o como principal (ou como plano B) e clique em <b>Salvar inteligência artificial</b>.</>,
    ],
  },
  {
    key: "google", title: "Gemini (Google)",
    steps: [
      <>Entre em {link("https://aistudio.google.com/apikey", "aistudio.google.com/apikey")} com a conta Google da empresa.</>,
      <>Clique em <b>Create API key</b>, escolha um projeto (ou crie um) e copie a chave (começa com <code>AIza</code>).</>,
      <>O Gemini tem uma cota grátis para testes; para uso diário com clientes, ative o faturamento no Google Cloud quando pedir.</>,
      <>Volte aqui e cole a chave no quadro <b>Gemini (Google)</b>. Marque como principal ou plano B e salve.</>,
    ],
  },
  {
    key: "anthropic", title: "Claude (Anthropic)",
    steps: [
      <>Entre em {link("https://platform.claude.com", "platform.claude.com")} e crie a conta da empresa.</>,
      <>Em <b>Billing</b>, compre crédito (a partir de US$ 5).</>,
      <>Em <b>API keys</b>, clique em <b>Create key</b>. Se aparecer a tela &ldquo;Com a federação de identidade, você não precisa de uma chave de API&rdquo;, clique em <b>Continuar com uma chave de API</b> (a federação é para servidores em nuvem, não para a Naya).</>,
      <>
        Preencha:
        <ul className="mt-1 list-disc pl-5">
          <li><b>Nome:</b> <code>Naya</code></li>
          <li><b>Expira:</b> <b>Nunca</b> ou <b>1 ano</b>. Se vencer, a Naya passa para o plano B até você colar uma nova.</li>
          <li><b>Conta vinculada:</b> deixe a sua.</li>
          <li><b>Escopo:</b> escolha <b>&ldquo;Esta chave só funciona no espaço de trabalho Default e não pode usar a Admin API&rdquo;</b>. A outra opção dá poder de administrar a conta e não funciona com a Naya.</li>
        </ul>
        Clique em <b>Criar chave</b> e copie (começa com <code>sk-ant-</code>). Ela só aparece uma vez.
      </>,
      <>Volte aqui e cole a chave no quadro <b>Claude (Anthropic)</b>. Marque como principal ou plano B e salve.</>,
    ],
  },
];

const FAQ = [
  ["Posso conectar mais de uma IA?", "Pode e é recomendado. Cole a chave de cada uma no quadro dela, escolha a principal e marque as outras como plano B. Se a principal ficar sem crédito, fora do ar ou com a chave vencida, a próxima responde na hora e o cliente nem percebe."],
  ["Já pago o ChatGPT Plus. Preciso pagar de novo?", "Sim, são coisas separadas. A assinatura do ChatGPT é para você conversar no site ou no app. Para a Naya responder seus clientes sozinha, 24 horas, ela usa a API, que é cobrada por uso, direto pela OpenAI."],
  ["Quanto vou gastar?", "Com o modelo padrão, cada resposta custa cerca de US$ 0,0005. Com US$ 5 dá para umas 10 mil respostas. E, na ordem “Cérebro primeiro”, a IA só entra quando o Cérebro e o menu não resolvem, então o gasto costuma ser bem menor."],
  ["E se gastar demais?", "O “Limite de gasto por dia” desta tela protege você: ao chegar no teto, a Naya volta a responder só pelo Cérebro e avisa. Para ficar ainda mais seguro, em platform.openai.com → Settings → Limits você também pode colocar um limite mensal na própria OpenAI."],
  ["A minha chave fica segura?", "Sim. Ela é guardada criptografada, nunca aparece na tela de novo e só o servidor da Naya consegue usar. Se desconfiar de algo, apague a chave no site da OpenAI e cole uma nova aqui."],
  ["Como sei que funcionou?", "Vá em Cérebro da IA → Simulador e faça uma pergunta que o Cérebro não responde sozinho. Embaixo da resposta aparecem o modelo, o tempo e o custo. Se der erro, a Naya explica o motivo (chave errada, sem crédito…)."],
  ["A IA pode inventar preço ou prometer coisas?", "Ela é instruída a usar só o que está no Cérebro e nunca inventar preços, descontos ou horários. Quando não sabe, diz que vai confirmar com a equipe. Quanto mais completo o Cérebro, melhores as respostas."],
];

export function AiConnectGuide({ connected }: { connected: boolean }) {
  return (
    <Card title="Como conectar a inteligência artificial" note="passo a passo, leva uns 5 minutos">
      <p className="mb-3 text-sm text-muted">
        A Naya funciona sem IA, respondendo pelo Cérebro. Com uma ou mais IAs conectadas, ela conversa de forma natural, entende perguntas escritas de qualquer jeito e responde em outros idiomas.
        Para isso, a sua empresa cria uma <b>chave da API</b> no site do provedor e cola aqui. O gasto é cobrado pelo provedor direto no seu cartão.
      </p>
      <div className="flex flex-col gap-2">
        {GUIDES.map((g) => (
          <details key={g.key} open={!connected && g.key === "openai"} className="rounded-lg border border-line p-3">
            <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
              {g.title}
            </summary>
            <ol className="mt-3 flex list-decimal flex-col gap-2 pl-5 text-sm">
              {g.steps.map((s, i) => <li key={i}>{s}</li>)}
            </ol>
          </details>
        ))}
      </div>
      <h3 className="mt-5 mb-2 text-sm font-semibold">Dúvidas comuns</h3>
      <div className="flex flex-col divide-y divide-line">
        {FAQ.map(([q, a]) => (
          <details key={q} className="py-2">
            <summary className="cursor-pointer text-sm font-medium">{q}</summary>
            <p className="mt-1 text-sm text-muted">{a}</p>
          </details>
        ))}
      </div>
    </Card>
  );
}
