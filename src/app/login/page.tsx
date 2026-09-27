import Link from "next/link";
import { sendMagicLink, sendPasswordLink, signInWithPassword } from "./actions";

const ERRORS: Record<string, string> = {
  email: "Digite um e-mail válido.",
  senha: "E-mail ou senha incorretos. Se ainda não criou a sua senha, use “Criar ou trocar minha senha”.",
  envio: "Não conseguimos enviar o e-mail. Confira se o e-mail foi cadastrado pela equipe.",
  limite: "Muitos e-mails pedidos em pouco tempo. Aguarde alguns minutos ou entre com a sua senha.",
  link: "O link expirou ou já foi usado. Peça um novo ou entre com a sua senha.",
};

const input = "rounded-lg border border-line bg-surface px-3 py-2.5 text-base text-ink";
const primary = "rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:bg-accent-ink";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { enviado, erro, modo, email } = await searchParams;
  const error = typeof erro === "string" ? ERRORS[erro] : undefined;
  const mode = modo === "link" ? "link" : modo === "senha-nova" ? "senha-nova" : "senha";
  const lastEmail = typeof email === "string" ? email : "";

  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Link href="/" className="font-display text-3xl font-bold">
          Naya<span className="text-accent">.ia</span>
        </Link>

        {enviado ? (
          <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-6">
            <h1 className="font-display text-xl font-semibold">Confira seu e-mail</h1>
            <p className="text-muted">
              {enviado === "senha" ? "Enviamos um link para você criar a sua senha." : "Enviamos um link de acesso."} Ele vale por 1 hora e abre em qualquer navegador ou celular.
            </p>
            <p className="text-sm text-muted">Use sempre o e-mail mais recente: pedir outro link cancela o anterior.</p>
            <Link href="/login" className="text-sm text-accent hover:underline">Voltar</Link>
          </div>
        ) : (
          <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-6">
            <h1 className="font-display text-xl font-semibold">
              {mode === "senha" ? "Entrar no painel" : mode === "link" ? "Receber link de acesso" : "Criar ou trocar minha senha"}
            </h1>
            {error && <p className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p>}

            {mode === "senha" && (
              <form action={signInWithPassword} className="flex flex-col gap-3">
                <label className="flex flex-col gap-1 text-sm text-muted">
                  E-mail
                  <input name="email" type="email" required autoComplete="email" defaultValue={lastEmail} className={input} />
                </label>
                <label className="flex flex-col gap-1 text-sm text-muted">
                  Senha
                  <input name="password" type="password" required autoComplete="current-password" className={input} />
                </label>
                <button className={primary}>Entrar</button>
              </form>
            )}

            {mode === "link" && (
              <form action={sendMagicLink} className="flex flex-col gap-3">
                <label className="flex flex-col gap-1 text-sm text-muted">
                  E-mail
                  <input name="email" type="email" required autoComplete="email" className={input} />
                </label>
                <button className={primary}>Receber link de acesso</button>
                <p className="text-xs text-muted">Bom para o primeiro acesso. Depois, crie a sua senha para não depender do e-mail.</p>
              </form>
            )}

            {mode === "senha-nova" && (
              <form action={sendPasswordLink} className="flex flex-col gap-3">
                <label className="flex flex-col gap-1 text-sm text-muted">
                  E-mail
                  <input name="email" type="email" required autoComplete="email" className={input} />
                </label>
                <button className={primary}>Enviar link para criar a senha</button>
              </form>
            )}

            <div className="flex flex-col gap-1.5 border-t border-line pt-3 text-sm">
              {mode !== "senha" && <Link href="/login" className="text-accent hover:underline">Entrar com e-mail e senha</Link>}
              {mode !== "link" && <Link href="/login?modo=link" className="text-accent hover:underline">Entrar com link por e-mail (primeiro acesso)</Link>}
              {mode !== "senha-nova" && <Link href="/login?modo=senha-nova" className="text-accent hover:underline">Criar ou trocar minha senha</Link>}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
