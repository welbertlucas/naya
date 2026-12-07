// F58: regra única de permissão das ferramentas da IA (barra "Peça para a Naya" e MCP).
// perm: a permissão da área (lista = qualquer uma delas basta); null = qualquer pessoa da empresa.
export type ToolPerm = string | readonly string[] | null;

// A ferramenta vale para quem tem a permissão ("*" = dono e equipe Naya). perms null = sem filtro por pessoa.
export const toolAllowed = (perm: ToolPerm, perms: string[] | null) =>
  perm === null || perms === null || perms.includes("*") || [perm].flat().some((p) => perms.includes(p));

// Some se TODAS as permissões dela vierem de módulos desligados.
export const toolBlocked = (perm: ToolPerm, blocked: string[]) => perm !== null && [perm].flat().every((p) => blocked.includes(p));
