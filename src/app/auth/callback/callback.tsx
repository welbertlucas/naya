"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/browser";

// O e-mail traz o acesso no fim do endereço (#access_token=...). Aqui ele vira a sessão do painel.
export function AuthCallback() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // O acesso só pode ser lido uma vez (o endereço é limpo logo em seguida).
    if (started.current) return;
    started.current = true;
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const accessToken = hash.get("access_token");
    const refreshToken = hash.get("refresh_token");
    const type = hash.get("type");
    const query = new URLSearchParams(window.location.search);
    const failure = hash.get("error_description") ?? hash.get("error") ?? query.get("error_description") ?? query.get("error");
    window.history.replaceState(null, "", window.location.pathname);
    if (!accessToken || !refreshToken) {
      Promise.resolve().then(() => setError(failure ? "O link expirou ou já foi usado. Peça um novo ou entre com a sua senha." : "Link de acesso incompleto."));
      return;
    }
    createClient()
      .auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
      .then(({ error: sessionError }) => {
        if (sessionError) setError("Não foi possível entrar com este link. Peça um novo.");
        else router.replace(type === "recovery" || type === "invite" ? "/conta/senha?nova=1" : "/painel");
      });
  }, [router]);

  return (
    <div className="flex w-full max-w-sm flex-col gap-4 rounded-xl border border-line bg-surface p-6">
      <div className="font-display text-2xl font-bold">Naya<span className="text-accent">.ia</span></div>
      {error ? (
        <>
          <p className="text-sm text-bad">{error}</p>
          <Link href="/login" className="rounded-lg bg-accent px-4 py-2.5 text-center font-medium text-white hover:bg-accent-ink">Voltar para o login</Link>
        </>
      ) : (
        <p className="animate-pulse text-sm text-muted">Entrando no painel…</p>
      )}
    </div>
  );
}
