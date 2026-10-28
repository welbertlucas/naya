// R2 e R3 (docs/DESENHO_RADAR_CAMPANHAS.md): o Radar não coloca mais mensagens na fila da IA; cria campanha com a lista e segue criando lembretes para a equipe.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { audienceFromForm } from "@/lib/campaign-audience";
import { SMART_LISTS } from "@/lib/radar";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const KEYS = SMART_LISTS.map((l) => l.key);
const form = (o: Record<string, string>) => Object.entries(o).reduce((f, [k, v]) => (f.append(k, v), f), new FormData());

describe("R2: Criar campanha com esta lista", () => {
  it("a tela troca o botão da fila da IA pelo da campanha, só para quem tem a permissão de campanhas", () => {
    const radar = src("src/app/c/[slug]/radar/page.tsx");
    expect(radar).not.toContain("Colocar na fila da IA");
    expect(radar).not.toContain('value="mensagem_ia"');
    expect(radar).toContain("Criar campanha com esta lista");
    expect(radar).toContain('canCampaign={hasPerm(perms, "campanhas")}');
    expect(radar).toContain("{canCampaign && (");
    expect(radar).toContain("formAction={createCampaignFromList}");
  });
  it("o público vai como lista pronta ou como filtro salvo, e só valores conhecidos passam", () => {
    expect(audienceFromForm(form({ type: "lista", list: KEYS[0] }), KEYS)).toEqual({ type: "lista", list: KEYS[0] });
    const id = "123e4567-e89b-12d3-a456-426614174000";
    expect(audienceFromForm(form({ type: "filtro", filter_id: id }), KEYS)).toEqual({ type: "filtro", filter_id: id });
    expect(audienceFromForm(form({ type: "lista", list: "inventada" }), KEYS)).toBeNull();
    expect(audienceFromForm(form({ type: "filtro", filter_id: "x" }), KEYS)).toBeNull();
  });
  it("a ação exige a permissão de campanhas, só aceita lista ou filtro da própria empresa e abre o passo 1", () => {
    const a = src("src/app/c/[slug]/campanhas/criador/actions.ts");
    const fn = a.slice(a.indexOf("export async function createCampaignFromList"), a.indexOf("// Passo 1: a mensagem"));
    expect(fn).toContain("await context(form)");
    expect(fn).toContain('audience.type !== "lista" && audience.type !== "filtro"');
    expect(fn).toContain('.eq("id", audience.filter_id).eq("client_id", client.id)');
    expect(fn).toContain("go(client.slug, `/${data.id}?passo=1`)");
    expect(fn).not.toContain("crm_tasks"); // não envia nada: só cria o rascunho
  });
});

describe("R3: lembrete para a equipe fica no Radar", () => {
  it("o servidor do Radar só cria lembretes (contato_equipe), mesmo que o navegador mande kind=mensagem_ia", () => {
    const a = src("src/app/c/[slug]/actions.ts");
    const fn = a.slice(a.indexOf("export async function queueTasks"), a.indexOf("export async function updateTask"));
    expect(fn).toContain('const kind = "contato_equipe";');
    expect(fn).not.toContain("mensagem_ia");
    expect(fn).not.toContain("media_url");
    expect(src("src/app/c/[slug]/radar/page.tsx")).toContain("Lembrete para a equipe</button>");
  });
});
