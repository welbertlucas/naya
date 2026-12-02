import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui";

// Política de privacidade (exigida pela Meta para publicar o app do WhatsApp e do Instagram).
// RASCUNHO INTERNO (F46, 13/10/2026): não é versão jurídica final, não está aprovado e NÃO deve ser publicado como está.
// Bloqueios para publicar: os marcadores XXX (razão social, CNPJ, canal de privacidade e responsável pelas solicitações) e o aviso
// [CONFIRMAR COM O RESPONSÁVEL] precisam ser resolvidos; a revisão por advogado está pendente. Endereço: decisão do responsável de não divulgar
// (risco assumido por ele; a questão está registrada para avaliação jurídica, sem endereço substituto).
// Detalhes e evidências: docs/f46-revisao-juridica.md, docs/f46-decisoes-institucionais.md e docs/f46-inventario-infraestrutura.md.
// Regiões confirmadas: só Vercel (gru1) e Supabase (sa-east-1). Azure Speech/Translator e Resend: NÃO confirmadas; não afirmar região.
// O acordo de tratamento de dados e os Termos de Serviço são entregas à parte.

export const metadata: Metadata = { title: "Política de privacidade · Naya.ia" };

const UPDATED = "Rascunho de 13 de outubro de 2026, ainda sem aprovação jurídica nem data de publicação";

const SECTIONS: { id?: string; title: string; body: string[] }[] = [
  {
    title: "Quem somos e quem decide sobre os seus dados",
    body: [
      "A Naya.ia é uma plataforma de atendimento com inteligência artificial usada por negócios de serviço (clínicas, estéticas, academias, salões, pousadas) para falar com seus clientes por WhatsApp e Instagram, e para agendar, enviar pesquisas e questionários e guardar o histórico do atendimento.",
      "Cada empresa que usa a Naya.ia define para que usa os seus dados e como atende você. No atendimento, a Naya.ia trata os dados em nome dessa empresa e segundo as instruções dela. Para alguns tratamentos próprios do serviço (como segurança, contas dos usuários da empresa e cobrança), a Naya.ia pode decidir sozinha como tratar. A divisão exata de papéis em cada situação está em revisão jurídica.",
      "Razão social: XXX. CNPJ: XXX. Canal de privacidade da Naya.ia: XXX. Responsável pelo atendimento inicial das solicitações dos titulares: XXX. [RASCUNHO INTERNO: os XXX são marcadores, não dados reais, e precisam ser preenchidos ou removidos antes de qualquer publicação.]",
    ],
  },
  {
    title: "Quais dados tratamos",
    body: [
      "Dados do seu cadastro e do canal: nome e foto de perfil que o aplicativo de mensagens informa, telefone ou identificador no canal, e e-mail, quando você ou a empresa o informam.",
      "Conteúdo do atendimento: mensagens, áudios e imagens que você envia, transcrições de áudio, resumos e notas feitas pela empresa, agendamentos e histórico de compras ou vendas registrado pela empresa.",
      "Pesquisas de satisfação e NPS: sua nota e os comentários livres que você escrever, ligados ao seu cadastro.",
      "Questionários: as respostas e o registro do seu aceite (texto aceito, data e hora, endereço de IP e dispositivo). Dependendo do que a empresa pedir, um questionário (por exemplo, PAR-Q ou anamnese) pode reunir dados de saúde, que são dados pessoais sensíveis. A base legal desse tratamento é definida pela empresa que pede o questionário e depende de avaliação jurídica.",
      "A inteligência artificial do atendimento é instruída a não pedir nem comentar dados de saúde. Mesmo assim, se você escrever esse tipo de informação, ela fica no histórico da conversa.",
      "Dados técnicos: o endereço de IP e o dispositivo no registro de aceite dos questionários, e registros de funcionamento do serviço (como erros, consumo de inteligência artificial e tempos de resposta).",
      "[CONFIRMAR COM O RESPONSÁVEL ANTES DE PUBLICAR: declaração institucional, não comprovada pelo código] Não vendemos seus dados e não usamos suas conversas para anúncios.",
    ],
  },
  {
    title: "Para que usamos",
    body: [
      "Responder suas perguntas, mostrar serviços, preços e horários, marcar e lembrar agendamentos, enviar pesquisas e questionários, enviar mensagens e e-mails combinados com a empresa, e passar a conversa para a equipe quando preciso.",
      "A base legal de cada uso depende da finalidade definida pela empresa que te atende e não é a mesma para todos os tratamentos.",
    ],
  },
  {
    title: "Com quem os dados passam",
    body: [
      "Para funcionar, a Naya.ia usa prestadores de serviço. Eles recebem apenas o necessário para a função de cada um:",
      "Inteligência artificial: o Google (Gemini) está em uso, para respostas e classificações, para a busca no material da empresa e, quando necessário, para transcrever áudios. A Anthropic e a OpenAI estão disponíveis como opção de configuração e só receberiam dados nas empresas que as habilitarem; não há uso delas comprovado até esta versão. Trechos da conversa e do material da empresa são enviados ao provedor em uso para gerar as respostas.",
      "Voz e tradução: o Microsoft Azure, para transcrever áudios, gerar respostas em voz e traduzir. Esses serviços são gerenciados pela Naya.ia, não pela empresa que te atende. A região do serviço ainda não foi confirmada.",
      "Canais de mensagem: a Meta (WhatsApp e Instagram), conforme o canal que você usa. O Telegram não aceita mais novas conexões e só aparece em conversas antigas guardadas para consulta. Quando a empresa escolhe a conexão não oficial do WhatsApp, as mensagens passam também por um gateway (Evolution API) operado pela Naya.ia.",
      "E-mail: o Resend, para enviar os e-mails.",
      "Hospedagem: o banco de dados (Supabase) e as funções do aplicativo (Vercel) estão configurados na região de São Paulo. Isso não significa que todo o tratamento acontece no Brasil: outros prestadores podem processar ou guardar dados em outros países, o que pode configurar transferência internacional. Estamos confirmando a localização de cada um.",
      "Os tokens e as chaves de acesso dos canais e das integrações ficam criptografados, numa área que só o servidor lê.",
    ],
  },
  {
    title: "Por quanto tempo guardamos",
    body: [
      "Não há apagamento automático por prazo para contatos, conversas e respostas. As conversas e demais dados ficam guardados enquanto a empresa usar a Naya.ia ou até serem excluídos, nos limites descritos abaixo. Os prazos de retenção das respostas de pesquisas e dos registros de aceite dos questionários ainda serão definidos.",
      "Fazemos cópia de segurança diária do banco. Ela é criptografada e guardada por 30 dias na infraestrutura do GitHub; o local de armazenamento não é especificado. Dados excluídos podem permanecer nessas cópias até elas expirarem. Esse prazo vale só para as cópias de segurança, não é um prazo de guarda dos dados em uso.",
    ],
  },
  {
    id: "exclusao",
    title: "Seus direitos e como excluir seus dados",
    body: [
      "Você pode pedir à empresa que te atende para confirmar o tratamento, acessar, corrigir ou excluir seus dados e para revogar consentimentos, nos termos da LGPD. A empresa é o primeiro ponto de contato e executa o pedido na Naya.ia; o papel da Naya.ia em cada tipo de pedido, o prazo de resposta e a forma de atendimento ainda estão em revisão jurídica. Enquanto o canal próprio da Naya.ia não for divulgado, faça o pedido diretamente à empresa.",
      "A exclusão é feita manualmente, por pessoa autorizada da empresa, na ficha do contato. Hoje só o dono da empresa tem essa permissão, a menos que ele a conceda a outros usuários. Pedir a exclusão numa conversa não a executa sozinho: a inteligência artificial não exclui dados.",
      "Para não receber mais mensagens automáticas, envie SAIR na conversa. Para e-mails, use o link de descadastro no rodapé.",
      "O que a exclusão de um contato apaga: o cadastro e os cadastros duplicados arquivados da mesma pessoa, a foto de perfil, a memória do cliente, as identidades nos canais, os agendamentos, as tarefas, as automações e e-mails individuais, as indicações e recompensas ligadas a ele, as respostas de questionários e o registro de aceite, os convites e respostas de pesquisas e de NPS (inclusive comentários), e os registros de mesclagem de cadastro. O consentimento e o pedido de SAIR registrados saem junto.",
      "O que não é apagado: o histórico das conversas (mensagens, notas, resumos e mídias) é preservado e passa a aparecer como “Contato excluído”, sem o vínculo com o cadastro. O texto dessas mensagens e notas pode conter dados pessoais que você escreveu. As vendas também permanecem, sem vínculo com o contato. As conversas abertas são encerradas.",
      "A exclusão também não alcança cópias que estão fora do banco: provedores de inteligência artificial, voz, tradução, e-mail e canais de mensagem, o gateway e as cópias de segurança.",
    ],
  },
];

export default function Privacy() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 px-4 py-10 sm:px-8 sm:py-16">
      <header><Link href="/"><Logo /></Link></header>
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-3xl font-bold">Política de privacidade</h1>
        <p className="text-sm text-muted">{UPDATED}.</p>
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
