import Link from "next/link";
import { LoginMap } from "@/components/login-map";
import { PasswordField } from "@/components/password-field";
import { Logo } from "@/components/ui";
import { sendMagicLink, sendPasswordLink, signInWithPassword } from "./actions";

const ERRORS: Record<string, string> = {
  email: "Digite um e-mail válido.",
  senha: "E-mail ou senha incorretos. Se ainda não criou a sua senha, use “Criar ou trocar minha senha”.",
  envio: "Não conseguimos enviar o e-mail. Confira se o e-mail foi cadastrado pela equipe.",
  limite: "Muitos e-mails pedidos em pouco tempo. Aguarde alguns minutos ou entre com a sua senha.",
  link: "O link expirou ou já foi usado. Peça um novo ou entre com a sua senha.",
};

// Visual no padrão do login do Atlas (decisão do dono, 06/12/2026): painel escuro com o mapa da Naya (o mesmo do site) à esquerda e o formulário grande
// à direita, nas cores do logo (violeta e azul). As três formas de entrar não mudaram: senha, link por e-mail e criar ou trocar a senha.
const FIELD = "flex items-stretch overflow-hidden rounded-[14px] border-[1.5px] border-[#DCDFE3] bg-[#F7F8F9] transition-[border-color,box-shadow,background-color] duration-150 focus-within:border-[#5b4dff] focus-within:bg-white focus-within:shadow-[0_0_0_4px_rgba(91,77,255,0.14)]";
const INPUT = "min-w-0 flex-1 border-0 bg-transparent px-[1.1rem] py-4 text-[1.05rem] text-ink outline-none";
const LABEL = "flex flex-col gap-2 text-[0.88rem] font-semibold text-ink";
const PRIMARY = "mt-3 rounded-[14px] bg-[linear-gradient(135deg,#7c5cff,#4f46e5)] p-[1.05rem] font-display text-base font-bold text-white shadow-[0_10px_24px_-12px_rgba(91,77,255,0.8),inset_0_1px_0_rgba(255,255,255,0.18)] transition-[filter,transform] hover:brightness-110 active:translate-y-px";
const TITLE = "mb-2 text-balance font-display text-[clamp(1.75rem,2.4vw,2.1rem)] font-bold leading-[1.2] tracking-[-0.025em] text-ink";
const LINK = "text-[0.88rem] font-semibold text-muted underline-offset-2 hover:text-[#5b4dff] hover:underline";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { enviado, erro, modo, email } = await searchParams;
  const error = typeof erro === "string" ? ERRORS[erro] : undefined;
  const mode = modo === "link" ? "link" : modo === "senha-nova" ? "senha-nova" : "senha";
  const lastEmail = typeof email === "string" ? email : "";

  return (
    <main className="grid min-h-screen bg-white lg:grid-cols-[minmax(0,1fr)_30rem]">
      {/* Painel escuro: céu noturno com estrelas e brilhos nas cores do logo, e o mapa da Naya do site no centro (como o globo do Atlas). */}
      <section className="relative isolate hidden flex-col overflow-hidden bg-[#070818] p-[clamp(1.75rem,4vw,3.25rem)] text-white lg:flex">
        <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(120%_85%_at_20%_110%,#2a1f7a_0%,#161a52_32%,#0b0d2e_60%,#070818_100%)]" />
        <div aria-hidden className="login-glow absolute -right-[10%] -top-[15%] -z-10 size-[55%] rounded-full bg-[#7c5cff]/25 blur-[90px]" />
        <div aria-hidden className="login-glow absolute -bottom-[20%] left-[15%] -z-10 size-[50%] rounded-full bg-[#3b82f6]/20 blur-[100px] [animation-delay:-8s]" />
        <div aria-hidden className="login-stars absolute inset-0 -z-10" />
        <div className="flex flex-1 items-center justify-center py-4">
          <LoginMap className="aspect-[16/11] w-[min(100%,calc(78vh*16/11))]" />
        </div>
      </section>

      <section className="flex flex-col items-center justify-center px-6 py-10 lg:px-10">
        <Link href="/" className="mb-10 self-center lg:hidden" aria-label="Naya.ia"><Logo /></Link>
        <div className="my-auto flex w-full max-w-[380px] flex-col">
          {enviado ? (
            <div className="flex flex-col" role="status">
              <h1 className={TITLE}>Confira o seu e-mail</h1>
              <p className="mb-2 leading-normal text-muted">
                {enviado === "senha" ? "Enviamos um link para você criar a sua senha." : "Enviamos um link de acesso."} Ele vale por 1 hora e abre em qualquer navegador ou celular.
              </p>
              <p className="mb-6 text-sm leading-normal text-muted">Use sempre o e-mail mais recente: pedir outro link cancela o anterior. Não chegou? Olhe também a caixa de spam.</p>
              <Link href="/login" className={`self-start ${LINK}`}>Voltar para o login</Link>
            </div>
          ) : (
            <>
              <h1 className={TITLE}>
                {mode === "senha" ? "Entrar na Naya" : mode === "link" ? "Receber link de acesso" : "Criar ou trocar minha senha"}
              </h1>
              <p className="mb-8 leading-normal text-muted">
                {mode === "senha" ? "Entre com o seu e-mail e a sua senha." : mode === "link" ? "Enviamos um link para você entrar sem senha. Bom para o primeiro acesso." : "Enviamos um link para você criar uma senha nova."}
              </p>
              {error && <p role="alert" className="mb-5 rounded-[12px] bg-bad-soft px-4 py-3 text-sm text-bad">{error}</p>}

              {mode === "senha" && (
                <form action={signInWithPassword} className="flex flex-col gap-4">
                  <label className={LABEL}>
                    E-mail
                    <span className={FIELD}><input name="email" type="email" required autoComplete="email" defaultValue={lastEmail} autoFocus={!lastEmail} className={INPUT} /></span>
                  </label>
                  <label className={LABEL}>
                    Senha
                    <PasswordField name="password" autoComplete="current-password" className={FIELD} inputClassName={INPUT} />
                  </label>
                  <Link href="/login?modo=senha-nova" className={`self-start ${LINK}`}>Esqueci ou ainda não criei minha senha</Link>
                  <button className={PRIMARY}>Entrar</button>
                </form>
              )}

              {mode === "link" && (
                <form action={sendMagicLink} className="flex flex-col gap-4">
                  <label className={LABEL}>
                    E-mail
                    <span className={FIELD}><input name="email" type="email" required autoComplete="email" autoFocus className={INPUT} /></span>
                  </label>
                  <button className={PRIMARY}>Receber link de acesso</button>
                  <p className="text-xs text-muted">Depois, crie a sua senha para não depender do e-mail.</p>
                </form>
              )}

              {mode === "senha-nova" && (
                <form action={sendPasswordLink} className="flex flex-col gap-4">
                  <label className={LABEL}>
                    E-mail
                    <span className={FIELD}><input name="email" type="email" required autoComplete="email" autoFocus className={INPUT} /></span>
                  </label>
                  <button className={PRIMARY}>Enviar link para criar a senha</button>
                </form>
              )}

              <div className="mt-8 flex flex-col gap-2 border-t border-line pt-5">
                {mode !== "senha" && <Link href="/login" className={`self-start ${LINK}`}>Entrar com e-mail e senha</Link>}
                {mode !== "link" && <Link href="/login?modo=link" className={`self-start ${LINK}`}>Entrar com link por e-mail (primeiro acesso)</Link>}
                {mode === "link" && <Link href="/login?modo=senha-nova" className={`self-start ${LINK}`}>Criar ou trocar minha senha</Link>}
              </div>
            </>
          )}
        </div>
        <p className="mt-10 text-center text-[11.4px] text-[#8A8F96]">Naya.ia · atendente de IA para academias</p>
      </section>
    </main>
  );
}
