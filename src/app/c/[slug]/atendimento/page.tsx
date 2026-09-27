import { redirect } from "next/navigation";

// O Painel de atendimento agora faz parte do Dashboard.
export default async function ServicePage({ params, searchParams }: PageProps<"/c/[slug]/atendimento">) {
  const { slug } = await params;
  const { periodo } = await searchParams;
  redirect(`/c/${slug}${typeof periodo === "string" ? `?periodo=${encodeURIComponent(periodo)}` : ""}`);
}
