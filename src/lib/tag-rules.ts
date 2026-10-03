// Mesma normalização do banco (set_contact_tags / rename_contact_tag): minúsculas, sem espaços nas pontas, até 30 caracteres.
export const normalizeTag = (t: string) => t.trim().toLowerCase().slice(0, 30);
export const TAG_MAX = 30;
