import { connectTelegram, disconnectTelegram } from "../actions";
import { Card, ChannelBadge, Field, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

const HOW: Record<string, string> = {
  whatsapp: "API oficial da Meta. No começo, a equipe Naya faz a conexão com você na implantação.",
  instagram: "Conta profissional do Instagram, conectada direto (não precisa de página do Facebook).",
  site: "Um código que você cola no seu site. A Naya atende os visitantes na hora.",
  telegram: "Um bot do Telegram com o nome da sua empresa. Grátis e sem aprovação.",
  messenger: "Página do Facebook. Chega depois do Instagram.",
};

const TELEGRAM_STEPS = [
  "No Telegram (celular ou computador), procure por @BotFather (tem o selo azul de verificado) e abra a conversa.",
  "Envie /newbot.",
  "Ele pede o nome do bot: escreva o nome da empresa, por exemplo “Studio Exemplo”.",
  "Depois pede o usuário do bot: precisa terminar em “bot”, por exemplo studioexemplo_bot.",
  "O BotFather responde com um token (uma linha como 123456789:AAH…). Copie a linha inteira e cole aqui embaixo.",
  "Clique em Conectar e mande um “oi” para o seu bot no Telegram: a Naya responde.",
];

export default async function ChannelSettings({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/canais">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const { data } = await (await createClient()).from("channels").select("id, kind, name, status, active, external_id").eq("client_id", client.id).order("created_at");
  const byKind = new Map((data ?? []).map((c) => [c.kind, c]));
  // Telegram de verdade (bot conectado pelo token), e não o canal de exemplo.
  const tg = (data ?? []).filter((c) => c.kind === "telegram" && c.external_id?.startsWith("tg-")).at(-1) ?? null;
  const hidden = <input type="hidden" name="slug" value={slug} />;

  return (
    <div className="flex flex-col gap-4">
      <Notice message={aviso} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {["whatsapp", "instagram", "site", "telegram", "messenger"].map((k) => {
          const c = k === "telegram" ? tg ?? byKind.get(k) : byKind.get(k);
          const real = k === "telegram" && tg;
          return (
            <Card key={k} title={CHANNEL_LABEL[k]}>
              <div className="flex flex-wrap items-center gap-3">
                <ChannelBadge kind={k} />
                {c ? <Pill tone={c.status === "conectado" ? "ok" : c.status === "erro" ? "bad" : "muted"}>{c.status === "conectado" ? (real ? "Conectado" : client.demo ? "Conectado (exemplo)" : "Conectado") : c.status === "erro" ? "Com erro" : "Desconectado"}</Pill> : <Pill>Não conectado</Pill>}
                {c && <span className="text-sm text-muted">{c.name}</span>}
              </div>
              <p className="text-sm text-muted">{HOW[k]}</p>
              {k !== "telegram" && <p className="text-xs text-muted">{k === "messenger" ? "Disponível em breve." : "A conexão fica disponível na próxima fase."}</p>}
              {k === "telegram" && (
                <div className="flex flex-col gap-3">
                  {tg?.status === "conectado" ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <a href={`https://t.me/${tg.name.replace(/^@/, "")}`} target="_blank" rel="noreferrer" className="text-sm font-medium text-accent underline">Abrir {tg.name} no Telegram</a>
                      <form action={disconnectTelegram}>{hidden}<input type="hidden" name="id" value={tg.id} /><button className={`${ghostButtonClass} text-bad`}>Desconectar</button></form>
                    </div>
                  ) : (
                    <>
                      <details open={!tg} className="rounded-lg border border-line p-3">
                        <summary className="cursor-pointer text-sm font-semibold">Como criar o bot (2 minutos)</summary>
                        <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-sm">{TELEGRAM_STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
                      </details>
                      <form action={connectTelegram} className="flex flex-wrap items-end gap-2">
                        {hidden}
                        <Field label="Token do bot (do BotFather)" className="min-w-0 flex-1">
                          <input name="token" required type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" placeholder="123456789:AAH…" className={inputClass} />
                        </Field>
                        <button className={buttonClass}>Conectar</button>
                      </form>
                      <p className="text-xs text-muted">O token fica criptografado e nunca aparece na tela de novo. Com o Telegram conectado, a Naya responde sozinha (Cérebro, menu e IA, como no simulador) e a equipe responde pelo painel em Conversas.</p>
                    </>
                  )}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
