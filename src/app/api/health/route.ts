// Verificação de "está no ar": usada pelo monitor que avisa se o bot parar.
export function GET() {
  return Response.json({ ok: true });
}
