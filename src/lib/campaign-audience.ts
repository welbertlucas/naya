// Público de uma campanha (sem dependência do servidor, para poder testar): lista do Radar, filtro salvo,
// etiquetas ou um filtro criado na hora. Fica em campaigns.audience.

export type Audience =
  | { type: "lista"; list: string }
  | { type: "filtro"; filter_id: string }
  | { type: "etiquetas"; tags: string[] }
  | { type: "novo"; conditions: Record<string, unknown> }
  | { type: "todos" };

const TEMPS = ["quente", "morno", "frio"];
const STAGES = ["novo", "follow_up", "qualificado", "agendado", "cliente", "perdido"];
const CHANNELS = ["whatsapp", "instagram", "site", "telegram", "google_chat", "clickup"];
const int = (v: FormDataEntryValue | null, max = 3650) => {
  const n = Number(String(v ?? "").trim());
  return String(v ?? "").trim() !== "" && Number.isInteger(n) && n >= 0 && n <= max ? n : undefined;
};

// Lê o público do formulário do passo 3 (só valores conhecidos passam).
export function audienceFromForm(form: FormData, knownLists: string[]): Audience | null {
  const type = String(form.get("type") ?? "");
  if (type === "todos") return { type };
  if (type === "lista") {
    const list = String(form.get("list") ?? "");
    return knownLists.includes(list) ? { type, list } : null;
  }
  if (type === "filtro") {
    const id = String(form.get("filter_id") ?? "");
    return /^[0-9a-f-]{36}$/.test(id) ? { type, filter_id: id } : null;
  }
  if (type === "etiquetas") {
    const tags = [...new Set(form.getAll("tags").map((t) => String(t).trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
    return tags.length ? { type, tags } : null;
  }
  if (type === "novo") {
    const pick = (key: string, allowed: string[]) => form.getAll(key).map(String).filter((v) => allowed.includes(v));
    const tags = form.getAll("tags_any").map((t) => String(t).trim()).filter(Boolean).slice(0, 20);
    const c = {
      temperature_in: pick("temperature_in", TEMPS),
      pipeline_stage_in: pick("pipeline_stage_in", STAGES),
      channel_in: pick("channel_in", CHANNELS),
      tags_any: tags,
      days_since_activity_gte: int(form.get("days_since_activity_gte")),
      days_since_attendance_gte: int(form.get("days_since_attendance_gte")),
      visits_gte: int(form.get("visits_gte"), 10000),
      days_to_birthday_lte: int(form.get("days_to_birthday_lte"), 366),
    };
    const conditions = Object.fromEntries(Object.entries(c).filter(([, v]) => (Array.isArray(v) ? v.length : v !== undefined)));
    return Object.keys(conditions).length ? { type, conditions } : null;
  }
  return null;
}

export function isAudience(a: unknown): a is Audience {
  const t = (a as { type?: string } | null)?.type;
  return t === "todos" || t === "lista" || t === "filtro" || t === "etiquetas" || t === "novo";
}
