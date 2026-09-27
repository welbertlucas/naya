import Link from "next/link";
import { updatePassword } from "./actions";
import { createClient } from "@/lib/supabase/server";

const ERRORS: Record<string, string> = {
  curta: "A senha precisa ter pelo menos 8 caracteres.",
  diferente: "As duas senhas não são iguais.",
  igual: "A nova senha é igual à atual.",
  fraca: "Senha muito fraca. Misture letras, números e símbolos.",
  falha: "Não foi possível salvar a senha. Tente de novo.",
};
const input = "rounded-lg border border-line bg-surface px-3 py-2.5 text-base text-ink";

// Criar ou trocar a senha de acesso ao painel.
export default async function PasswordPage({ searchParams }: PageProps<"/conta/senha">) {
  const { erro, ok, nova } = await searchParams;
  const { data } = await (await createClient()).auth.getUser();
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Link href="/painel" className="font-display text-3xl font-bold">naya<span className="text-accent">.ia</span></Link>
        <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-6">
          <h1 className="font-display text-xl font-semibold">{nova ? "Crie a sua senha" : "Minha senha"}</h1>
          <p className="text-sm text-muted">{data.user?.email}</p>
          {ok ? (
            <>
              <p className="rounded-lg bg-ok-soft px-3 py-2 text-sm text-ok">Senha salva. Nos próximos acessos, entre com o e-mail e esta senha.</p>
              <Link href="/painel" className="rounded-lg bg-accent px-4 py-2.5 text-center font-medium text-white hover:bg-accent-ink">Ir para o painel</Link>
            </>
          ) : (
            <form action={updatePassword} className="flex flex-col gap-3">
              {typeof erro === "string" && ERRORS[erro] && <p className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{ERRORS[erro]}</p>}
              <label className="flex flex-col gap-1 text-sm text-muted">
                Nova senha (mínimo 8 caracteres)
                <input name="password" type="password" required minLength={8} autoComplete="new-password" className={input} />
              </label>
              <label className="flex flex-col gap-1 text-sm text-muted">
                Repita a senha
                <input name="confirm" type="password" required minLength={8} autoComplete="new-password" className={input} />
              </label>
              <button className="rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:bg-accent-ink">Salvar senha</button>
              <Link href="/painel" className="text-center text-sm text-muted hover:text-ink">Agora não</Link>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
