import "server-only";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { applyModulePerms } from "@/lib/module-access";
import { getModuleAccess, noteShadow } from "@/lib/module-access-data";

export type Client = {
  id: string; slug: string; name: string; segment: string; timezone: string; plan: string; demo: boolean; city: string | null;
  cnpj: string | null; cep: string | null; street: string | null; street_number: string | null; complement: string | null; neighborhood: string | null;
  phone: string | null; email: string | null; opened_on: string | null;
};

export const getUser = cache(async () => {
  const { data } = await (await createClient()).auth.getUser();
  if (!data.user) redirect("/login");
  return data.user;
});

// Empresa pelo endereço. As regras de acesso do banco já escondem empresas de outras pessoas.
export const getClientBySlug = cache(async (slug: string): Promise<Client> => {
  const { data } = await (await createClient()).from("clients").select("id, slug, name, segment, timezone, plan, demo, city, cnpj, cep, street, street_number, complement, neighborhood, phone, email, opened_on").eq("slug", slug).maybeSingle();
  if (!data) notFound();
  return data as Client;
});

// Permissões de verdade de quem está logado (o banco decide).
export const realPerms = cache(async (clientId: string): Promise<string[]> => {
  const { data } = await (await createClient()).rpc("my_perms", { target: clientId });
  return (data as string[] | null) ?? [];
});

// "Ver como": o dono (ou a equipe Naya) escolhe um perfil para ver o sistema como ele.
// Muda só o que aparece (menus, telas, alertas); salvar e apagar seguem as permissões de verdade.
export const VIEW_AS_COOKIE = "naya_ver_como";
export const viewAs = cache(async (clientId: string): Promise<{ roleId: string; name: string; perms: string[] } | null> => {
  const raw = (await cookies()).get(VIEW_AS_COOKIE)?.value ?? "";
  const [cid, roleId] = raw.split(":");
  if (cid !== clientId || !roleId || !(await realPerms(clientId)).includes("*")) return null;
  const { data } = await (await createClient()).from("roles").select("id, name, perms, is_owner").eq("client_id", clientId).eq("id", roleId).maybeSingle();
  return data ? { roleId: data.id, name: data.name, perms: data.is_owner ? ["*"] : ((data.perms as string[] | null) ?? []) } : null;
});

// Permissões para decidir o que aparece na tela (as do perfil escolhido em "Ver como", se houver).
// Módulos comerciais desligados (só em enforcement = on) tiram da lista as permissões das áreas que governam.
export const myPerms = cache(async (clientId: string): Promise<string[]> => {
  const [base, access] = await Promise.all([viewAs(clientId).then((v) => v?.perms ?? realPerms(clientId)), getModuleAccess(clientId)]);
  noteShadow(clientId, access, "ui:menu");
  return applyModulePerms(base, access);
});

export const hasPerm = (perms: string[], perm: string) => perms.includes("*") || perms.includes(perm);

export const isStaff = cache(async () => {
  const { data } = await (await createClient()).rpc("is_staff");
  return data === true;
});
