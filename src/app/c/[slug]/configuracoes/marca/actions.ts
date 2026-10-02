"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { FONTS, isHex } from "@/lib/brand-kit";
import { createClient } from "@/lib/supabase/server";

// Salva o kit da marca. Os arquivos já foram enviados pelo navegador para marca/<empresa>/.
export async function saveBrandKit(form: FormData) {
  const supabase = await createClient();
  const slug = String(form.get("slug") ?? "");
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const back = (m: string): never => {
    revalidatePath(`/c/${slug}`, "layout");
    redirect(`/c/${slug}/configuracoes/marca?aviso=${encodeURIComponent(m)}`);
  };
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "configuracoes" });
  if (!allowed) back("O seu cargo não pode alterar o kit da marca.");
  const str = (k: string, max = 200) => String(form.get(k) ?? "").trim().slice(0, max) || null;
  const own = (p: string | null) => (p && p.startsWith(`${client.id}/`) ? p : null);
  const colors = Object.fromEntries(["primary", "secondary", "accent", "dark", "light"].map((k) => [k, form.get(`color_${k}`)]).filter(([, v]) => isHex(v)));
  const font = (k: string) => (FONTS.includes(str(k) ?? "") ? str(k) : null);
  const photos = form.getAll("photos").map(String).filter((p) => own(p)).slice(0, 24);
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const { error } = await supabase.from("brand_kits").upsert({
    client_id: client.id, display_name: str("display_name", 120), slogan: str("slogan"), logo_path: own(str("logo_path", 400)),
    logo_light_path: own(str("logo_light_path", 400)), colors, font_heading: font("font_heading"), font_body: font("font_body"), photos,
    instagram: str("instagram", 80)?.replace(/^@/, "") ?? null, site: str("site"), whatsapp: str("whatsapp", 40),
    updated_by_name: (me as string | null) ?? "Equipe", updated_at: new Date().toISOString(),
  });
  back(error ? "Não foi possível salvar o kit da marca." : "Kit da marca salvo. Ele já vale para as artes, os relatórios e as apresentações.");
}

// Volta tudo para o padrão Naya.ia (os arquivos enviados continuam guardados).
export async function resetBrandKit(form: FormData) {
  const supabase = await createClient();
  const slug = String(form.get("slug") ?? "");
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (client) await supabase.from("brand_kits").delete().eq("client_id", client.id);
  revalidatePath(`/c/${slug}`, "layout");
  redirect(`/c/${slug}/configuracoes/marca?aviso=${encodeURIComponent("Kit da marca removido: voltou o padrão Naya.ia.")}`);
}
