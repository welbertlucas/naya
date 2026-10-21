// Catálogo dos módulos comerciais (direito de uso por empresa). O estado de cada empresa fica no banco (client_modules);
// aqui ficam só o que o código precisa saber de cada módulo: nome, dependências e as permissões de usuário que ele governa.
// Fundação: nada no app consulta este catálogo ainda, e nenhum comportamento muda por causa dele.
// Serviços, profissionais, Contatos, Configurações e Equipe são núcleo compartilhado e não entram aqui.

export const MODULE_KEYS = ["agenda"] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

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
