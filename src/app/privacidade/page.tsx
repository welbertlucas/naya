import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui";

// Política de privacidade simples (exigida pela Meta para publicar o app do WhatsApp e do Instagram).
// A versão completa, com acordo de tratamento de dados, vem na Fase 2 (primeiros clientes pagantes).

export const metadata: Metadata = { title: "Política de privacidade · Naya.ia" };

const UPDATED = "28 de setembro de 2026";

const SECTIONS: { id?: string; title: string; body: string[] }[] = [
  {
    title: "Quem somos",
    body: [
      "A Naya.ia é uma atendente de inteligência artificial usada por negócios de serviço (clínicas, estéticas, academias, salões, pousadas) para responder os clientes pelo WhatsApp, Instagram, Telegram e chat do site.",
      "Quando você conversa com uma empresa que usa a Naya.ia, essa empresa é a responsável pelos seus dados (controladora, pela LGPD). A Naya.ia trata os dados em nome dela (operadora), só para fazer o atendimento.",
    ],
  },
  {
    title: "Quais dados usamos",
    body: [
      "Nome e foto de perfil que o aplicativo de mensagens informa, seu número de telefone ou identificador no canal, as mensagens, áudios e imagens que você envia, e os agendamentos que você faz.",
      "Não pedimos nem guardamos dados de saúde na memória do cliente. Não vendemos seus dados e não usamos suas conversas para anúncios.",
    ],
  },
  {
    title: "Para que usamos",
    body: [
      "Responder suas perguntas, mostrar serviços, preços e horários, marcar e lembrar agendamentos, e passar a conversa para a equipe da empresa quando preciso.",
      "Para entender e responder, partes da conversa podem ser processadas por provedores de inteligência artificial, tradução e voz (por exemplo Anthropic, OpenAI, Google e Microsoft Azure), só durante o atendimento.",
    ],
  },
  {
    title: "Onde ficam e por quanto tempo",
    body: [
      "Os dados ficam em servidores no Brasil (São Paulo), com acesso restrito à empresa que te atende. Senhas e chaves de acesso ficam criptografadas.",
      "Guardamos as conversas enquanto a empresa usar a Naya.ia ou até você pedir para apagar.",
    ],
  },
  {
    id: "exclusao",
    title: "Seus direitos e como apagar seus dados",
    body: [
      "Para não receber mais mensagens automáticas, envie SAIR na conversa.",
      "Para ver, corrigir ou apagar seus dados, envie na própria conversa “quero apagar meus dados” ou peça diretamente à empresa que te atende. A equipe dela apaga seu contato, suas conversas e sua memória de cliente em até 15 dias.",
    ],
  },
];

export default function Privacy() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 px-4 py-10 sm:px-8 sm:py-16">
      <header><Link href="/"><Logo /></Link></header>
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-3xl font-bold">Política de privacidade</h1>
        <p className="text-sm text-muted">Atualizada em {UPDATED}.</p>
      </div>
      {SECTIONS.map((s) => (
        <section key={s.title} id={s.id} className="flex flex-col gap-2">
          <h2 className="font-display text-xl font-semibold">{s.title}</h2>
          {s.body.map((p) => <p key={p} className="leading-relaxed text-muted">{p}</p>)}
        </section>
      ))}
    </main>
  );
}
