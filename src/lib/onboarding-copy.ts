// Onboarding Inteligente (F1): os textos da tela. Ficam num arquivo só para a revisão (jurídica e de produto) não depender de achar texto espalhado em componentes.
// ATENÇÃO: o aviso de privacidade abaixo é a PROPOSTA de interface do desenho (docs/DESENHO_ONBOARDING_INTELIGENTE.md, 11.10). Antes de ligar o fluxo para uma empresa real, ele
// precisa ser conferido e preenchido só com informações confirmadas (pendência O5); ao mudar o texto, mude PRIVACY_NOTICE_VERSION em onboarding-service.ts para a leitura ser pedida de novo.

export const PRIVACY_NOTICE_TITLE = "Privacidade e proteção de dados";
export const PRIVACY_NOTICE_PARAGRAPHS = [
  "Vamos utilizar as informações fornecidas para conhecer sua empresa e preparar uma proposta de conhecimento para a Naya, que será revisada por você antes de ser aplicada.",
  "Informe apenas o necessário para descrever o negócio e orientar o atendimento. Evite incluir dados pessoais, documentos, informações de saúde ou dados privados de clientes, alunos e colaboradores.",
  "Algumas informações poderão ser processadas pelo provedor de inteligência artificial configurado para sua empresa, conforme as condições aplicáveis ao serviço. Consulte nosso Aviso de Privacidade para entender como os dados são tratados, por quanto tempo são mantidos e como exercer seus direitos.",
  "Ao continuar, você confirma que leu este aviso. Essa confirmação não substitui um consentimento específico quando ele for exigido para uma finalidade de tratamento.",
];
export const PRIVACY_NOTICE_LINK = { href: "/privacidade", label: "Aviso de Privacidade completo" };

// Antes de todo campo aberto.
export const PRIVACY_GUIDANCE =
  "Informe apenas os dados necessários para descrever sua empresa e orientar o atendimento. Evite inserir CPF, documentos pessoais, dados de saúde, dados financeiros ou informações privadas de alunos, clientes e colaboradores. Se precisar descrever uma situação, prefira exemplos sem identificação de pessoas.";

export const STATUS_LABEL: Record<string, string> = { rascunho: "Em preenchimento", respondido: "Respondido", proposto: "Proposta pronta para revisar", revisado: "Revisado, pronto para aplicar", aplicado: "Aplicado", descartado: "Descartado" };
export const SCOPE_LABEL: Record<string, string> = { preencher: "Preencher o questionário", aplicar: "Aplicar ao Cérebro", confirmar_reforcados: "Confirmar itens reforçados (preços, regras, cobrança, saúde)" };
export const REQUIRED_LABEL: Record<string, string> = { essencial: "Essencial", condicional: "Depende do seu caso", opcional: "Opcional" };
export const ORIGIN_LABEL: Record<string, string> = { declarada_responsavel: "Escrito pela empresa", declarada_equipe_naya: "Escrito pela equipe Naya", sugerida_ia: "Sugerido pela IA", existente: "Já no Cérebro" };
export const DISCARD_LABEL: Record<string, string> = { instrucao_negar_ia: "Tinha uma instrução para negar ser IA", duplicada: "Já existia", ia_inventou_dado: "A IA trouxe um dado que você não escreveu", ia_fora_do_formato: "Sugestão da IA descartada" };
export const GRANT_STATE = (g: { revoked_at?: string; revoked_reason?: string; expires_at: string }, now: Date) =>
  g.revoked_at ? (g.revoked_reason === "substituida" ? "Substituída" : "Revogada") : Date.parse(g.expires_at) > now.getTime() ? "Ativa" : "Vencida";

// Exemplos de tom da Naya (pergunta V01). São só pontos de partida: a pessoa edita antes de salvar. A Naya fala sempre como Naya e nunca nega ser uma IA.
export const TONE_EXAMPLES: { label: string; text: string }[] = [
  { label: "Descontraído", text: "Oi! Aqui é a Naya, da recepção. Fico feliz em ajudar! Respondo de forma leve e direta, como numa conversa de WhatsApp, chamo a pessoa de você e uso poucas gírias. Exemplo: \"Oi! Tudo bem? Posso te ajudar com os planos ou com os horários?\"" },
  { label: "Formal", text: "Olá, aqui é a Naya, da equipe de atendimento. Respondo com cordialidade e objetividade, tratando a pessoa por senhor ou senhora quando ela preferir, sem gírias e sem emojis. Exemplo: \"Bom dia. Em que posso ajudá-lo(a) hoje?\"" },
  { label: "Com emojis", text: "Oi! A Naya por aqui 😊 Falo de forma animada e acolhedora, com alguns emojis (💪🏋️‍♀️✨), sem exagerar: no máximo dois por mensagem. Exemplo: \"Oi! Que bom falar com você 😊 Como posso te ajudar?\"" },
  { label: "Motivacional", text: "Oi! Aqui é a Naya. Falo com energia e incentivo, valorizando cada passo da pessoa, sem prometer resultado. Exemplo: \"Que legal você querer começar! Vamos juntos nessa. Me conta seu objetivo?\"" },
  { label: "Direto", text: "Aqui é a Naya. Respondo em frases curtas e claras, indo direto ao que foi perguntado, sem rodeios. Exemplo: \"Oi, aqui é a Naya. Quer que eu passe os planos ou os horários?\"" },
];
