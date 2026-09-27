import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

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

export const myPerms = cache(async (clientId: string): Promise<string[]> => {
  const { data } = await (await createClient()).rpc("my_perms", { target: clientId });
  return (data as string[] | null) ?? [];
});

export const hasPerm = (perms: string[], perm: string) => perms.includes("*") || perms.includes(perm);

export const isStaff = cache(async () => {
  const { data } = await (await createClient()).rpc("is_staff");
  return data === true;
});
