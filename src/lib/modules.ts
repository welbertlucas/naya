// Catálogo dos módulos comerciais (direito de uso por empresa). O estado de cada empresa fica no banco (client_modules);
// aqui ficam só o que o código precisa saber de cada módulo: nome, dependências e as permissões de usuário que ele governa.
// Serviços, profissionais, Contatos, Configurações e Equipe são núcleo compartilhado e não entram aqui.

export const MODULE_KEYS = ["agenda", "marketing", "maquinas", "satisfacao", "questionarios", "relatorios", "mcp", "radar"] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

// Módulos DESLIGADOS NA PLATAFORMA INTEIRA, para toda empresa, independentemente do que está no banco (client_modules e
// module_enforcement). Decisão do dono em 29/10/2026: a Naya não agenda por enquanto, em nenhum canal. Com a chave aqui, o módulo
// conta como bloqueado em todo ponto que consulta módulos (telas, ações, máquinas, chat, MCP, resumo diário). Para religar, basta
// tirar a chave desta lista: nada é apagado (agendamentos, máquinas e configurações continuam no banco).
// Decisão do dono em 03/12/2026 (núcleo do piloto): a Naya começa simples, só com Conversas e IA, Cérebro, Contatos, canais e configurações
// básicas. Marketing Digital, Máquinas, Satisfação, Questionários, Relatórios, Naya via MCP e Radar ficam desligados do mesmo jeito.
export const PLATFORM_OFF: readonly ModuleKey[] = ["agenda", "marketing", "maquinas", "satisfacao", "questionarios", "relatorios", "mcp", "radar"];

export type ModuleInfo = {
  key: ModuleKey;
  name: string;
  description: string;
  // Módulos que precisam estar habilitados para este funcionar (núcleo não conta).
  dependsOn: ModuleKey[];
  // Permissões de usuário (src/lib/profiles.ts) que este módulo governa: com o módulo desligado, nenhuma delas dá acesso à área.
  permissions: string[];
};

export const MODULES: Record<ModuleKey, ModuleInfo> = {
  agenda: {
    key: "agenda",
    name: "Agenda",
    description: "Agenda de atendimentos, lembretes e confirmações, e agendamento online.",
    dependsOn: [],
    permissions: ["agenda"],
  },
  marketing: {
    key: "marketing",
    name: "Marketing Digital",
    description: "Campanhas, fila de envios, indicações, criador de artes, textos, modelos do WhatsApp e e-mail marketing.",
    dependsOn: [],
    permissions: ["campanhas"],
  },
  maquinas: {
    key: "maquinas",
    name: "Máquinas",
    description: "Envios automáticos: follow-up, cobranças e ativos sem passagem do EVO, aniversário, pedido de e-mail.",
    dependsOn: [],
    permissions: ["automacoes"],
  },
  satisfacao: {
    key: "satisfacao",
    name: "Satisfação",
    description: "Pesquisas de NPS, respostas e visão geral da satisfação.",
    dependsOn: [],
    permissions: ["nps"],
  },
  questionarios: {
    key: "questionarios",
    name: "Questionários",
    description: "Modelos de questionário, respostas e pendências.",
    dependsOn: [],
    permissions: ["questionarios", "questionarios_respostas"],
  },
  relatorios: {
    key: "relatorios",
    name: "Relatórios",
    description: "Relatórios gerados, histórico e atas.",
    dependsOn: [],
    permissions: ["relatorios"],
  },
  mcp: {
    key: "mcp",
    name: "Naya via MCP",
    description: "Conector para consultar a empresa pelo Claude ou pelo ChatGPT.",
    dependsOn: [],
    permissions: ["conectores"],
  },
  radar: {
    key: "radar",
    name: "Radar",
    description: "Visão geral do Radar, funil (Kanban) e lembretes da equipe. Contatos e etiquetas ficam no núcleo.",
    dependsOn: [],
    permissions: ["radar"],
  },
};

// Mesmo formato exigido pela coluna client_modules.module_key.
export const MODULE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,40}$/;

export const isModuleKey = (value: unknown): value is ModuleKey => typeof value === "string" && (MODULE_KEYS as readonly string[]).includes(value);

// Módulos que também precisam estar ligados para `key` funcionar (dependências diretas e indiretas, sem repetir e sem incluir o próprio).
export function requiredModules(key: ModuleKey): ModuleKey[] {
  const seen = new Set<ModuleKey>();
  const visit = (k: ModuleKey) => {
    for (const dep of MODULES[k].dependsOn) {
      if (!seen.has(dep) && dep !== key) {
        seen.add(dep);
        visit(dep);
      }
    }
  };
  visit(key);
  return [...seen];
}
