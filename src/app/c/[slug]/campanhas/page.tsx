import { redirect } from "next/navigation";

export default async function CampaignsPage({ params }: PageProps<"/c/[slug]/campanhas">) {
  const { slug } = await params;
  redirect(`/c/${slug}/campanhas/indicacoes`);
}
