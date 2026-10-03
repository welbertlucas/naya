import { redirect } from "next/navigation";

// A lista de E-mail Marketing virou o filtro "E-mail Marketing" da página única de Máquinas. A rota antiga continua valendo.
export default async function EmailMarketingRedirect({ params, searchParams }: PageProps<"/c/[slug]/maquinas/email-marketing">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  redirect(`/c/${slug}/maquinas?filtro=email${typeof aviso === "string" && aviso ? `&aviso=${encodeURIComponent(aviso)}` : ""}`);
}
