"use server";

import { redirect } from "next/navigation";
import { isStaff } from "@/lib/data";
import { SEGMENTS } from "@/lib/profiles";
import { createClient } from "@/lib/supabase/server";

const str = (form: FormData, key: string, max = 120) => String(form.get(key) ?? "").trim().slice(0, max);
const slugify = (name: string) =>
  name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "empresa";

// Nova empresa (só a equipe Naya; o banco também confere). Já nasce com perfis, configurações e a IA no modo sistema.
export async function createCompany(form: FormData) {
  if (!(await isStaff())) redirect("/painel?aviso=" + encodeURIComponent("Só a equipe Naya cria empresas."));
  const name = str(form, "name");
  if (!name) redirect("/painel?aviso=" + encodeURIComponent("Escreva o nome da empresa."));
  const segment = SEGMENTS.some((s) => s.key === str(form, "segment")) ? str(form, "segment") : "outro";
  const plan = ["teste", "essencial", "completo"].includes(str(form, "plan")) ? str(form, "plan") : "teste";
  const supabase = await createClient();
  const base = slugify(name);
  for (let i = 0; i < 20; i++) {
    const slug = i ? `${base}-${i + 1}` : base;
    const { error } = await supabase.from("clients").insert({ name, slug, segment, plan });
    if (!error) redirect(`/c/${slug}/primeiros-passos`);
    if (error.code !== "23505") break;
  }
  redirect("/painel?aviso=" + encodeURIComponent("Não foi possível criar a empresa."));
}
