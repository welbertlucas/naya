import { redirect } from "next/navigation";

// "Nova máquina" agora fica no fim da página de Máquinas ("Criar uma máquina do zero"). A rota antiga continua valendo.
export default async function NovaMaquinaPage({ params }: PageProps<"/c/[slug]/maquinas/nova">) {
  const { slug } = await params;
  redirect(`/c/${slug}/maquinas#criar`);
}
