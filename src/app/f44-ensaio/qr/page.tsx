import { notFound } from "next/navigation";
import { ensaioConfig } from "@/lib/f44-ensaio";
import { QrEnsaio } from "./qr-ensaio";

// Página TEMPORÁRIA do ensaio F44: mostra o QR da instância ensaio2 da empresa de teste. Só existe com F44_ENSAIO=1 fora de produção
// (senão 404) e exige login (proxy.ts). Será substituída pela tela definitiva de Canais.
export const dynamic = "force-dynamic";
const CHANNEL_ID = "4b76a260-8fe6-49c3-a832-67808c0fc817"; // canal da ensaio2

export default function Page() {
  if (!ensaioConfig()) notFound();
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-lg font-semibold">Conectar o WhatsApp (ensaio)</h1>
      <p className="text-sm">No celular do chip: WhatsApp &gt; Aparelhos conectados &gt; Conectar um aparelho.</p>
      <QrEnsaio channelId={CHANNEL_ID} />
    </main>
  );
}
