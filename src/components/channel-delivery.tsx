import { CHANNEL_DELIVERY } from "@/lib/automacoes-board";
import { CHANNEL_COLOR, CHANNEL_LABEL } from "@/lib/channels";

const LEVEL: Record<string, { label: string; cls: string }> = {
  sim: { label: "envia", cls: "text-ok" }, parcial: { label: "envia com ressalva", cls: "text-warn" }, nao: { label: "não envia ainda", cls: "text-muted" },
};

// Canais da empresa e o que cada um faz com uma mensagem automática. Mostra a verdade por canal: a Naya é omnichannel,
// então as máquinas nunca assumem só WhatsApp.
export function ChannelDelivery({ channels }: { channels: { kind: string; name: string; status: string }[] }) {
  // Um item por tipo de canal (a empresa pode ter mais de um chat do site, por exemplo).
  const kinds = [...new Set(channels.map((c) => c.kind))];
  if (!kinds.length) return <p className="text-sm text-muted">Nenhum canal conectado ainda. Conecte em Configurações → Canais.</p>;
  return (
    <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
      {kinds.map((kind) => {
        const d = CHANNEL_DELIVERY[kind] ?? { level: "nao" as const, note: "Ainda não envia mensagens automáticas." };
        const live = channels.some((c) => c.kind === kind && c.status === "conectado");
        const lv = LEVEL[live ? d.level : "nao"];
        return (
          <li key={kind} className="flex flex-col gap-0.5 rounded-lg border border-line p-3 text-sm">
            <span className="flex flex-wrap items-center gap-2">
              <span className="size-2.5 rounded-full" style={{ background: CHANNEL_COLOR[kind] ?? "#6b6178" }} />
              <b>{CHANNEL_LABEL[kind] ?? kind}</b>
              <span className={`text-xs ${lv.cls}`}>{live ? lv.label : "desconectado"}</span>
            </span>
            <span className="text-xs text-muted">{d.note}</span>
          </li>
        );
      })}
    </ul>
  );
}
