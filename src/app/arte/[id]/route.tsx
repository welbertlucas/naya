import { type NextRequest } from "next/server";
import { validArtSignature } from "@/lib/art-sign";
import { renderArt } from "@/lib/art-render";
import { cleanContent, isFormat, isTemplate } from "@/lib/arts";
import { getBrand } from "@/lib/brand-kit-data";
import { createAdminClient } from "@/lib/supabase/admin";

// Arte pública por link assinado (WhatsApp e Canva buscam a imagem por aqui).
export async function GET(request: NextRequest, ctx: RouteContext<"/arte/[id]">) {
  const { id } = await ctx.params;
  const f = request.nextUrl.searchParams.get("f");
  if (!isFormat(f) || !validArtSignature(id, f, request.nextUrl.searchParams.get("t"))) return new Response("Link inválido", { status: 403 });
  const admin = createAdminClient();
  const { data: art } = await admin.from("content_arts").select("client_id, content, template").eq("id", id).maybeSingle();
  if (!art) return new Response("Arte não encontrada", { status: 404 });
  return renderArt({ content: cleanContent(art.content), template: isTemplate(art.template) ? art.template : "foto", format: f, brand: await getBrand(art.client_id, true) });
}
