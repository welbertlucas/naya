import { Card, ChannelBadge, Pill } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

const HOW: Record<string, string> = {
  whatsapp: "API oficial da Meta. No começo, a equipe Naya faz a conexão com você na implantação.",
  instagram: "Conta profissional do Instagram, conectada direto (não precisa de página do Facebook).",
  site: "Um código que você cola no seu site. A Naya atende os visitantes na hora.",
  telegram: "Um bot do Telegram com o nome da sua empresa. Grátis e sem aprovação.",
  messenger: "Página do Facebook. Chega depois do Instagram.",
  discord: "Comandos no seu servidor do Discord. Para comunidades e cursos.",
  google_chat: "Para empresas que usam o Google Workspace: a Naya responde num espaço do Google Chat e pode avisar a equipe lá (transferências, nota baixa, resumo do dia).",
  clickup: "Para quem organiza o trabalho no ClickUp: a Naya conversa pelo ClickUp Chat e pode avisar a equipe no canal escolhido.",
};

export default async function ChannelSettings({ params }: PageProps<"/c/[slug]/configuracoes/canais">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const { data } = await (await createClient()).from("channels").select("id, kind, name, status, active").eq("client_id", client.id).order("created_at");
  const byKind = new Map((data ?? []).map((c) => [c.kind, c]));

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {["whatsapp", "instagram", "site", "telegram", "google_chat", "clickup", "messenger", "discord"].map((k) => {
        const c = byKind.get(k);
        return (
          <Card key={k} title={CHANNEL_LABEL[k]}>
            <div className="flex flex-wrap items-center gap-3">
              <ChannelBadge kind={k} />
              {c ? <Pill tone={c.status === "conectado" ? "ok" : c.status === "erro" ? "bad" : "muted"}>{c.status === "conectado" ? (client.demo ? "Conectado (exemplo)" : "Conectado") : c.status === "erro" ? "Com erro" : "Desconectado"}</Pill> : <Pill>Não conectado</Pill>}
              {c && <span className="text-sm text-muted">{c.name}</span>}
            </div>
            <p className="text-sm text-muted">{HOW[k]}</p>
            <p className="text-xs text-muted">{["messenger", "discord"].includes(k) ? "Disponível em breve." : ["google_chat", "clickup"].includes(k) ? "Conexão pela API oficial de cada um, sem custo extra. Fica disponível junto com os outros canais, depois do simulador." : "A conexão fica disponível na próxima fase, depois do simulador."}</p>
          </Card>
        );
      })}
    </div>
  );
}
