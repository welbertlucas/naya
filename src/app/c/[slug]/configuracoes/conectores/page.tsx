import { redirect } from "next/navigation";

// Conectores saíram das Configurações e viraram um menu próprio (permissão "Naya via MCP").
export default async function OldConnectors({ params }: PageProps<"/c/[slug]/configuracoes/conectores">) {
  const { slug } = await params;
  redirect(`/c/${slug}/conectores`);
}
