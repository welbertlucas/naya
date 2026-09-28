import { createAdminClient } from "@/lib/supabase/admin";

// Código do chat do site: <script src="https://.../widget.js?c=<canal>" async></script>
// Mostra um botão flutuante que abre a janela do chat (iframe isolado, no domínio da Naya).
export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("c") ?? "";
  const js = (body: string) => new Response(body, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300" } });
  if (!/^[0-9a-f-]{36}$/.test(id)) return js("/* Naya: código do chat inválido */");
  const { data } = await createAdminClient().from("channels").select("settings, status, active").eq("id", id).eq("kind", "site").maybeSingle();
  if (!data || !data.active || data.status !== "conectado") return js("/* Naya: chat desativado */");
  const color = /^#[0-9a-fA-F]{6}$/.test((data.settings as { color?: string })?.color ?? "") ? (data.settings as { color: string }).color : "#6d4aff";
  const origin = (process.env.NEXT_PUBLIC_SITE_URL ?? url.origin).replace(/\/$/, "");
  return js(`(function(){
  if (window.__nayaChat) return; window.__nayaChat = 1;
  var o = ${JSON.stringify(origin)}, id = ${JSON.stringify(id)}, color = ${JSON.stringify(color)}, open = false;
  var f = document.createElement("iframe");
  f.src = o + "/chat/" + id; f.title = "Chat de atendimento";
  f.style.cssText = "position:fixed;bottom:88px;right:20px;width:370px;height:560px;max-width:calc(100vw - 40px);max-height:calc(100vh - 110px);border:0;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.25);z-index:2147483000;display:none;background:#fff";
  var b = document.createElement("button");
  b.type = "button"; b.setAttribute("aria-label", "Abrir o chat de atendimento");
  b.style.cssText = "position:fixed;bottom:20px;right:20px;width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;background:" + color + ";color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.25);z-index:2147483000;display:grid;place-items:center";
  var chat = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var close = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  b.innerHTML = chat;
  b.onclick = function(){ open = !open; f.style.display = open ? "block" : "none"; b.innerHTML = open ? close : chat; b.setAttribute("aria-label", open ? "Fechar o chat" : "Abrir o chat de atendimento"); };
  function add(){ document.body.appendChild(f); document.body.appendChild(b); }
  if (document.body) add(); else document.addEventListener("DOMContentLoaded", add);
})();`);
}
