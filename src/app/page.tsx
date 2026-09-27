import Link from "next/link";

// Página inicial provisória do Naya.ia (a landing completa, com a demo ao vivo, vem na Fase 1).

const CHANNELS = ["WhatsApp", "Instagram", "Chat do site", "Telegram"];

const POINTS = [
  { title: "Responde na hora", text: "Tira dúvidas sobre serviços, preços e horários a qualquer hora, com o jeito de falar do seu negócio. Entende áudio também." },
  { title: "Agenda sozinha", text: "Mostra os horários livres, confirma com o cliente e manda lembrete antes do atendimento." },
  { title: "Não deixa ninguém esquecido", text: "Volta a falar com quem pediu preço e não agendou, com quem faltou e com quem sumiu." },
  { title: "Presta contas todo dia", text: "Às 8h você recebe por e-mail as conversas, os agendamentos, as vendas e quem espera resposta sua." },
];

export default function Home() {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-16 px-4 py-10 sm:px-8 sm:py-16">
      <header className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon.svg" alt="" width={32} height={32} />
          <span className="font-display text-xl font-bold">
            Naya<span className="text-accent">.ia</span>
          </span>
        </span>
        <Link href="/login" className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium hover:border-accent">Entrar</Link>
      </header>

      <section className="flex flex-col gap-6">
        <p className="w-fit rounded-full bg-accent-soft px-3 py-1 text-sm font-medium text-accent">Em construção</p>
        <h1 className="font-display text-4xl font-bold leading-tight sm:text-5xl">
          A atendente de IA que responde, agenda e vende pelo seu negócio.
        </h1>
        <p className="max-w-2xl text-lg text-muted">
          Para clínicas, estéticas, academias, salões e pousadas. Um só atendimento em todos os canais, com o
          conhecimento do seu negócio e sempre dentro das suas regras.
        </p>
        <ul className="flex flex-wrap gap-2">
          {CHANNELS.map((c) => (
            <li key={c} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm">
              {c}
            </li>
          ))}
        </ul>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        {POINTS.map((p) => (
          <article key={p.title} className="rounded-2xl border border-line bg-surface p-6">
            <h2 className="font-display text-lg font-semibold">{p.title}</h2>
            <p className="mt-2 text-muted">{p.text}</p>
          </article>
        ))}
      </section>

      <footer className="border-t border-line pt-6 text-sm text-muted">© {new Date().getFullYear()} Naya.ia</footer>
    </main>
  );
}
