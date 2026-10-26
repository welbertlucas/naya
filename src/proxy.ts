import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { checkBackend } from "@/lib/env-guard";

const PUBLIC_PATHS = ["/login", "/auth", "/api/health", "/convite", "/indicacao", "/minhas-indicacoes", "/arte/", "/agendar", "/pesquisa", "/p/", "/q/", "/privacidade", "/sair-email", "/api/email/descadastro", "/api/email/resend-webhook"];

// Verificação de saúde do banco para o monitor externo: não usa sessão, então nem monta o cliente do Supabase (caminho exato, sem prefixo).
export const HEALTH_DB_PATH = "/api/health/db";
export const HEALTH_WORKER_PATH = "/api/health/worker"; // batimento do automations-worker (F07-B): idem, sem sessão
export const HEALTH_BACKUP_PATH = "/api/health/backup"; // batimento do backup diário (F06): idem, sem sessão
export const HEALTH_GATEWAY_BACKUP_PATH = "/api/health/gateway-backup"; // último backup válido do gateway (F47): idem, sem sessão

// Renova a sessão a cada navegação e manda para o login quem não está logado.
export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (pathname === HEALTH_DB_PATH || pathname === HEALTH_WORKER_PATH || pathname === HEALTH_BACKUP_PATH || pathname === HEALTH_GATEWAY_BACKUP_PATH) return NextResponse.next();
  // F18: Preview/Development apontando para banco remoto não liberado: nada é servido (nem login).
  const guard = checkBackend();
  if (!guard.ok) {
    console.error(`Ambiente bloqueado (F18): ${guard.reason}`);
    return new NextResponse("Ambiente bloqueado: este ambiente não pode usar o banco configurado.", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  let response = NextResponse.next({ request });

  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  // A raiz só redireciona para /painel (o site institucional é o projeto naya-site).
  const isPublic = request.nextUrl.pathname === "/" || PUBLIC_PATHS.some((path) => request.nextUrl.pathname.startsWith(path));

  if (!data?.claims && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  // Webhooks dos canais e dos avisos de integração ficam de fora: eles se autenticam pela assinatura (do canal ou da integração).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|api/webhooks|api/integracoes|api/cron|api/mcp|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
