// O filtro "este template é usado em algum passo" precisa chegar ao PostgREST como JSON válido. Passar a lista de objetos
// direto para .contains() virava "cs.{[object Object]}" e as máquinas de chat com passo de e-mail ficavam fora do "Usado por"
// e do aviso ao desativar/arquivar o template.
import { PostgrestClient } from "@supabase/postgrest-js";
import { describe, expect, it } from "vitest";
import { templateInStepsFilter } from "@/lib/email-marketing-rules";

const ID = "11111111-1111-4111-8111-111111111111";

describe("templateInStepsFilter", () => {
  it("gera JSON de lista com o template", () => {
    expect(JSON.parse(templateInStepsFilter(ID))).toEqual([{ email_template_id: ID }]);
  });
  it("vira cs.[{...}] na URL do PostgREST (e não cs.{[object Object]})", async () => {
    let url = "";
    const client = new PostgrestClient("http://x/rest/v1", { fetch: (async (u: string) => { url = String(u); return new Response("[]", { status: 200, headers: { "content-type": "application/json" } }); }) as typeof fetch });
    await client.from("automations").select("name").contains("steps", templateInStepsFilter(ID));
    const filter = new URL(url).searchParams.get("steps");
    expect(filter).toBe(`cs.[{"email_template_id":"${ID}"}]`);
    expect(filter).not.toContain("[object");
  });
  it("o jeito antigo (lista de objetos) era inválido", async () => {
    let url = "";
    const client = new PostgrestClient("http://x/rest/v1", { fetch: (async (u: string) => { url = String(u); return new Response("[]", { status: 200 }); }) as typeof fetch });
    await client.from("automations").select("name").contains("steps", [{ email_template_id: ID }] as never);
    expect(new URL(url).searchParams.get("steps")).toContain("[object Object]");
  });
});
