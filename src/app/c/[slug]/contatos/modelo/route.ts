import { CONTACT_IMPORT_COLUMNS } from "@/lib/export-columns";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { toCsv } from "@/lib/csv";

// Modelo de planilha para importar contatos: cabeçalho + uma linha de exemplo (a pessoa apaga essa linha
// e preenche as próprias, mantendo os títulos das colunas).
export async function GET(_request: Request, ctx: RouteContext<"/c/[slug]/contatos/modelo">) {
  const { slug } = await ctx.params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "clientes")) return new Response("O seu perfil não tem acesso aos contatos.", { status: 403 });
  const table = [CONTACT_IMPORT_COLUMNS.map((c) => c.label), CONTACT_IMPORT_COLUMNS.map((c) => c.example)];
  return new Response(toCsv(table), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="modelo-importar-contatos.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
