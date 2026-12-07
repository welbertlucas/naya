import { revokeMcpToken } from "./actions";
import { McpConnect } from "@/components/mcp-connect";
import { Card, Empty, ExternalLinkIcon, NoAccess, PageHeader, Pill, ghostButtonClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "nunca");

// Adivinha qual IA a conexão usa pelo nome que a pessoa deu (ex.: "Claude da recepção"), para linkar direto pro app
// dela — só faz sentido para Claude e ChatGPT, onde "abrir o site" é de fato o próximo passo pra colar o endereço.
// O Gemini fica de fora: o app dele no site/celular ainda não aceita conector personalizado (só o Gemini CLI, que
// conecta por um arquivo de configuração no computador, sem nenhum site pra abrir) — ver o aviso na lista abaixo.
const guessGuide = (name: string) => {
  const n = name.toLowerCase();
  if (n.includes("claude")) return GUIDES.find((g) => g.key === "claude");
  if (n.includes("chatgpt") || n.includes("gpt")) return GUIDES.find((g) => g.key === "chatgpt");
  return undefined;
};

const GUIDES = [
  {
    key: "claude", title: "Claude (funciona no plano grátis)", tag: "grátis", url: "https://claude.ai",
    steps: [
      "Gere o endereço acima e copie.",
      "Abra claude.ai (ou o app do Claude no computador) e clique no seu nome → Configurações → Conectores.",
      "Clique em “Adicionar conector personalizado”. Em Nome, escreva Naya; em URL, cole o endereço.",
      "Em Autenticação, deixe “Sem login” (o Claude já marca sozinho) e não adicione cabeçalho. O aviso amarelo é normal: a segurança está no próprio endereço, que é secreto e só seu. Clique em Adicionar.",
      "Numa conversa nova, clique no botão de ferramentas (ícone de ajustes ou “+”) e confira se “Naya” está ligado.",
      "Peça, por exemplo: “quem está esperando resposta na Naya?” ou “como está a agenda de amanhã?”. Na primeira vez, o Claude pede permissão para usar a Naya: clique em Permitir.",
    ],
    note: "No plano grátis do Claude cabe 1 conector personalizado: a Naya precisa ser o único. Depois de adicionado no site, ele aparece também no app do celular.",
  },
  {
    key: "chatgpt", title: "ChatGPT (só nos planos pagos: Plus, Pro, Business)", tag: "pago", url: "https://chatgpt.com",
    steps: [
      "Gere o endereço acima e copie.",
      "Abra chatgpt.com no computador (no app do celular não funciona) → clique no seu nome → Configurações → Apps e conectores.",
      "Em Configurações avançadas, ligue o Modo desenvolvedor.",
      "Clique em Criar (ou “Criar app”). Em Nome, escreva Naya; em URL do servidor MCP, cole o endereço; em Autenticação, escolha Sem autenticação. Marque que confia no app e clique em Criar.",
      "Numa conversa nova, clique em “+” → Mais → Modo desenvolvedor, ligue a Naya e faça o pedido.",
    ],
    note: "No ChatGPT grátis não existe conector personalizado. Quem não tem plano pago pode usar o Claude grátis ou a barra “Peça para a Naya”.",
  },
  {
    key: "gemini", title: "Gemini CLI (grátis, para quem usa o terminal)", tag: "técnico", url: "https://gemini.google.com",
    steps: [
      "Gere o endereço acima e copie.",
      "Abra o arquivo de configuração do Gemini CLI (.gemini/settings.json na sua pasta de usuário).",
      "Dentro de \"mcpServers\", acrescente: \"naya\": { \"httpUrl\": \"COLE_O_ENDEREÇO_AQUI\" }",
      "Abra o Gemini CLI de novo e digite /mcp para conferir se a Naya aparece.",
    ],
    note: "O app do Gemini no celular e no site ainda não aceita conector personalizado.",
  },
];

export default async function Connectors({ params }: PageProps<"/c/[slug]/conectores">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "conectores")) return <NoAccess area="Naya via MCP" moduleOff={await permBlockedByModule(client.id, "conectores", "tela")} />;
  const supabase = await createClient();
  const [{ data: tokens }, { data: auth }] = await Promise.all([
    supabase.from("mcp_tokens").select("id, name, user_id, user_name, created_at, last_used_at, revoked_at").eq("client_id", client.id).order("created_at", { ascending: false }),
    supabase.auth.getUser(),
  ]);
  const active = (tokens ?? []).filter((t) => !t.revoked_at);
  const revoked = (tokens ?? []).filter((t) => t.revoked_at).slice(0, 5);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Naya via MCP" subtitle="Converse com a Naya de dentro do seu Claude ou ChatGPT, no computador ou no celular" />
      <details open={active.length === 0} className="rounded-2xl border border-line bg-surface p-5">
        <summary className="cursor-pointer font-display text-lg font-semibold">Use a Naya pelo seu Claude ou ChatGPT <span className="ml-1 text-xs font-normal text-muted">conector MCP</span></summary>
        <p className="mb-4 mt-4 text-sm text-muted">
          Com o conector, você conversa com a Naya de dentro do Claude ou do ChatGPT, no computador ou no celular, sem abrir o painel:
          “quem está esperando resposta?”, “como foi a semana?”, “quem está livre sexta às 10h?”, “marque a Carla quinta às 15h”.
          A IA usa a <b>sua assinatura</b> (sem custo para a empresa) e só vê o que o <b>seu perfil</b> pode ver. Agendar e desmarcar sempre pedem a sua confirmação.
          Cada pessoa gera o próprio endereço. <b>Trate o endereço como uma senha</b>: não mande em grupo nem cole em lugar público. Se vazar, revogue aqui e gere outro.
        </p>
      </details>

      {/* Fechado por padrão, como os outros blocos da tela; abre só no clique. */}
      <details className="rounded-2xl border border-line bg-surface p-5">
        <summary className="cursor-pointer font-display text-lg font-semibold">Conexões ativas <span className="ml-1 text-xs font-normal text-muted">{active.length > 0 ? `${active.length} · ` : ""}cada endereço funciona até ser revogado ou a pessoa sair da empresa</span></summary>
        <div className="mt-4 flex flex-col gap-4">
        <div className={active.length > 0 ? "border-b border-line pb-4" : ""}>
          {/* Sempre visível: dá para gerar mais de um endereço (um por IA, ex.: um para o Claude e outro para o ChatGPT). */}
          <span className="mb-2 block text-sm font-medium">Gerar nova conexão</span>
          <McpConnect slug={slug} />
        </div>
        {active.length === 0 ? <Empty>Nenhuma conexão ainda. Gere um endereço acima.</Empty> : (
          <ul className="flex flex-col divide-y divide-line">
            {active.map((t) => {
              const guide = guessGuide(t.name);
              const isGemini = t.name.toLowerCase().includes("gemini");
              return (
                <li key={t.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                  <b>{t.name}</b>
                  <span className="text-muted">{t.user_id === auth.user?.id ? "sua" : `de ${t.user_name ?? "alguém da equipe"}`}</span>
                  <span className="text-xs text-muted">criada em {date(t.created_at)} · último uso: {date(t.last_used_at)}</span>
                  <div className="ml-auto flex items-center gap-2">
                    {guide && (
                      <a href={guide.url} target="_blank" rel="noreferrer" title={`Abrir ${guide.title.split(" (")[0]}`} className={`${ghostButtonClass} flex items-center gap-1.5`}>
                        <ExternalLinkIcon /> Abrir {guide.title.split(" (")[0]}
                      </a>
                    )}
                    {isGemini && (
                      <span className="text-xs text-muted" title="O app do Gemini no site e no celular ainda não aceita conector personalizado. O Gemini CLI conecta por um arquivo de configuração no computador — não tem site pra abrir; veja o passo a passo em “Como conectar”.">
                        Sem app pra abrir: conecta por arquivo de configuração
                      </span>
                    )}
                    <form action={revokeMcpToken}>
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="id" value={t.id} />
                      <button className={`${ghostButtonClass} text-bad`}>Revogar</button>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {revoked.length > 0 && <p className="mt-3 text-xs text-muted">Revogadas recentemente: {revoked.map((t) => t.name).join(", ")}.</p>}
        </div>
      </details>

      <Card title="Como conectar" note="passo a passo">
        <div className="flex flex-col gap-2">
          {GUIDES.map((g, i) => (
            <details key={g.key} open={i === 0 && active.length === 0} className="relative rounded-lg border border-line p-3">
              <summary className="flex cursor-pointer items-center gap-2 pr-7 text-sm font-semibold">
                {g.title} <Pill tone={g.tag === "grátis" ? "ok" : g.tag === "pago" ? "warn" : "muted"}>{g.tag}</Pill>
              </summary>
              {/* Fora do <summary> de propósito: clicar aqui abre o site, sem abrir/fechar o passo a passo. */}
              <a href={g.url} target="_blank" rel="noreferrer" title="Abrir e entrar na conta" aria-label="Abrir e entrar na conta"
                className="absolute right-3 top-3 flex size-6 items-center justify-center rounded-md text-muted hover:bg-ground hover:text-accent">
                <ExternalLinkIcon />
              </a>
              <ol className="mt-3 flex list-decimal flex-col gap-1.5 pl-5 text-sm">{g.steps.map((s) => <li key={s}>{s}</li>)}</ol>
              <p className="mt-2 text-xs text-muted">{g.note}</p>
            </details>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">Os nomes dos menus do Claude e do ChatGPT mudam de vez em quando. Se algum botão estiver diferente, procure por “Conectores” ou “Apps”.</p>
      </Card>
    </div>
  );
}
