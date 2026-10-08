// Permissões por tela do Naya e perfis sugeridos. O dono (perfil "Dono") e a equipe Naya sempre veem tudo.

export const PERMISSIONS: { key: string; label: string }[] = [
  { key: "conversas", label: "Conversas" },
  { key: "radar", label: "Radar (CRM)" },
  { key: "agenda", label: "Agenda" },
  { key: "clientes", label: "Clientes" },
  { key: "nps", label: "Satisfação (NPS)" },
  { key: "questionarios", label: "Questionários (modelos e envio)" },
  { key: "questionarios_respostas", label: "Respostas dos questionários (dados sensíveis)" },
  { key: "campanhas", label: "Campanhas e indicações" },
  { key: "relatorios", label: "Relatórios" },
  { key: "cerebro", label: "Cérebro da IA" },
  { key: "catalogo", label: "Serviços e profissionais" },
  { key: "automacoes", label: "Máquinas" },
  { key: "conectores", label: "Naya via MCP (Claude e ChatGPT)" },
  { key: "configuracoes", label: "Configurações" },
  { key: "equipe", label: "Usuários e permissões" },
  { key: "exportar_dados", label: "Exportar dados (baixar planilhas de contatos e relatórios)" },
  { key: "excluir_contatos", label: "Excluir contatos (LGPD: apaga o contato e os dados dele; o histórico das conversas fica)" },
];
export const ALL_PERMS = PERMISSIONS.map((p) => p.key);

export const PROFILE_PRESETS: { name: string; description: string; perms: string[] }[] = [
  { name: "Gerente", description: "Cuida da operação: vê e mexe em tudo, menos usuários.", perms: ALL_PERMS.filter((p) => p !== "equipe" && p !== "questionarios_respostas" && p !== "exportar_dados" && p !== "excluir_contatos") }, // respostas de questionários (dados de saúde) e exportação de dados (LGPD: tira dados em massa do sistema) só por escolha explícita (idem excluir_contatos: apagar um contato é irreversível)
  { name: "Atendente", description: "Atende, agenda e acompanha os clientes.", perms: ["conversas", "radar", "agenda", "clientes", "nps"] },
  { name: "Recepção", description: "Conversas, agenda e satisfação.", perms: ["conversas", "agenda", "nps"] },
  { name: "Profissional", description: "Quem atende: a agenda e a ficha dos clientes.", perms: ["agenda", "clientes"] },
  { name: "Marketing", description: "Campanhas, indicações, artes, satisfação e relatórios.", perms: ["campanhas", "nps", "relatorios", "cerebro"] },
];

export const PERM_GROUPS: { title: string; keys: string[] }[] = [
  { title: "Atendimento", keys: ["conversas", "radar", "agenda", "clientes", "nps", "questionarios", "questionarios_respostas"] },
  { title: "Marketing e resultados", keys: ["campanhas", "relatorios"] },
  { title: "Gestão", keys: ["cerebro", "conectores", "catalogo", "automacoes", "configuracoes", "equipe", "exportar_dados", "excluir_contatos"] },
];

export const SEGMENTS: { key: string; label: string }[] = [
  { key: "estetica", label: "Estética e beleza" },
  { key: "clinica", label: "Clínica (médica, odontológica, terapias)" },
  { key: "academia", label: "Academia ou estúdio" },
  { key: "salao", label: "Salão e barbearia" },
  { key: "pousada", label: "Hotel e pousada" },
  { key: "escola", label: "Escola e cursos" },
  { key: "outro", label: "Outro" },
];
