// F08: exclusão de contato (LGPD). Parte do servidor: remove a foto do Storage depois do commit, anota o resultado na auditoria e traduz os erros.
// A parte do banco (o que sai, o que fica, quem pode) é provada em tests/integration/f08-exclusao-contato.test.ts.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CONTACT_PHOTO_BUCKET, deleteContactAndFiles, type ContactDeletionDeps } from "@/lib/contact-deletion";
import { ALL_PERMS, PERM_GROUPS, PERMISSIONS, PROFILE_PRESETS } from "@/lib/profiles";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const LOG = "33333333-3333-4333-8333-333333333333";

function deps(over: Partial<ContactDeletionDeps> = {}, out: Record<string, unknown> = { log_id: LOG, storage_paths: [`${CLIENT}/${CONTACT}.jpg`], result: { cadastros: 1, conversas_preservadas: 2 } }) {
  const calls = { removed: [] as string[][], saved: [] as Record<string, number>[] };
  const d: ContactDeletionDeps = {
    rpc: vi.fn(async () => ({ data: out, error: null })),
    removeFiles: vi.fn(async (paths: string[]) => { calls.removed.push(paths); return { error: null }; }),
    saveResult: vi.fn(async (_id: string, result: Record<string, number>) => { calls.saved.push(result); }),
    ...over,
  };
  return { d, calls };
}

describe("F08: exclusão de contato, parte do servidor", () => {
  it("remove a foto do contato depois do commit e grava o resultado na auditoria", async () => {
    const { d, calls } = deps();
    const r = await deleteContactAndFiles(d, CLIENT, CONTACT);
    expect(r).toMatchObject({ ok: true, pendingFiles: 0 });
    expect(d.rpc).toHaveBeenCalledWith(CONTACT);
    expect(calls.removed).toEqual([[`${CLIENT}/${CONTACT}.jpg`]]);
    expect(calls.saved).toEqual([{ cadastros: 1, conversas_preservadas: 2, arquivos_removidos: 1, arquivos_pendentes: 0 }]);
    expect(r.ok && r.notice).toContain("Contato excluído");
  });

  it("sem foto não chama o Storage", async () => {
    const { d, calls } = deps({}, { log_id: LOG, storage_paths: [], result: { cadastros: 1 } });
    expect(await deleteContactAndFiles(d, CLIENT, CONTACT)).toMatchObject({ ok: true, pendingFiles: 0 });
    expect(d.removeFiles).not.toHaveBeenCalled();
    expect(calls.saved).toEqual([{ cadastros: 1, arquivos_removidos: 0, arquivos_pendentes: 0 }]);
  });

  it("só remove arquivos da pasta da própria empresa", async () => {
    const outsider = "99999999-9999-4999-8999-999999999999";
    const { d, calls } = deps({}, { log_id: LOG, storage_paths: [`${outsider}/${CONTACT}.jpg`, `${CLIENT}/${CONTACT}.jpg`, "../x.jpg", 42], result: {} });
    await deleteContactAndFiles(d, CLIENT, CONTACT);
    expect(calls.removed).toEqual([[`${CLIENT}/${CONTACT}.jpg`]]);
  });

  it("se o Storage falhar, o contato continua excluído e o arquivo pendente fica registrado (sem desfazer nada)", async () => {
    const { d, calls } = deps({ removeFiles: vi.fn(async () => ({ error: { message: "storage fora do ar" } })) });
    const r = await deleteContactAndFiles(d, CLIENT, CONTACT);
    expect(r).toMatchObject({ ok: true, pendingFiles: 1 });
    expect(r.ok && r.notice).toContain("não pôde ser removida");
    expect(calls.saved[0]).toMatchObject({ arquivos_removidos: 0, arquivos_pendentes: 1 });
    // exceção do Storage também não derruba a exclusão
    const boom = deps({ removeFiles: vi.fn(async () => { throw new Error("rede"); }) });
    expect(await deleteContactAndFiles(boom.d, CLIENT, CONTACT)).toMatchObject({ ok: true, pendingFiles: 1 });
  });

  it("falha ao gravar a auditoria final não desfaz a exclusão", async () => {
    const { d } = deps({ saveResult: vi.fn(async () => { throw new Error("falhou"); }) });
    expect(await deleteContactAndFiles(d, CLIENT, CONTACT)).toMatchObject({ ok: true });
  });

  it("erros do banco viram mensagens claras e nada é removido do Storage", async () => {
    const run = async (error: { code?: string; message: string }) => {
      const { d } = deps({ rpc: vi.fn(async () => ({ data: null, error })) });
      const r = await deleteContactAndFiles(d, CLIENT, CONTACT);
      expect(d.removeFiles).not.toHaveBeenCalled();
      expect(d.saveResult).not.toHaveBeenCalled();
      return r;
    };
    expect(await run({ code: "42501", message: "sem acesso a este contato" })).toEqual({ ok: false, message: "Você não tem permissão para excluir este contato." });
    expect(await run({ code: "P0001", message: "Este cadastro foi mesclado em outro. Exclua a partir do cadastro ativo." })).toEqual({ ok: false, message: "Este cadastro foi mesclado em outro. Exclua a partir do cadastro ativo." });
    const generic = await run({ code: "XX000", message: "detalhe interno do banco" });
    expect(generic).toEqual({ ok: false, message: "Não foi possível excluir o contato. Nada foi apagado." });
  });

  it("o bucket das fotos de contato é o mesmo em que o servidor grava a foto", () => {
    expect(CONTACT_PHOTO_BUCKET).toBe("fotos-contatos");
    expect(readFileSync(join(process.cwd(), "src/lib/contact-photo.ts"), "utf8")).toContain(`storage.from("${CONTACT_PHOTO_BUCKET}")`);
  });
});

describe("F08: permissão excluir_contatos", () => {
  it("existe, aparece no grupo Gestão e não vem em nenhum perfil sugerido (só o Dono, que tem tudo)", () => {
    expect(ALL_PERMS).toContain("excluir_contatos");
    expect(PERMISSIONS.some((p) => p.key === "excluir_contatos")).toBe(true);
    expect(PERM_GROUPS.find((g) => g.title === "Gestão")?.keys).toContain("excluir_contatos");
    for (const preset of PROFILE_PRESETS) expect(preset.perms, preset.name).not.toContain("excluir_contatos");
  });
});

describe("F08: nenhum outro caminho de exclusão de contato", () => {
  it("só a função delete_contact apaga contato pelo painel; o único delete direto no código é o do servidor que desfaz uma criação concorrente", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && /from\(\s*["']contacts["']\s*\)\s*\.delete\(/.test(readFileSync(p, "utf8"))) hits.push(p.replace(`${process.cwd()}/`, ""));
      }
    };
    walk(join(process.cwd(), "src"));
    expect(hits).toEqual(["src/lib/contact-resolve.ts"]);
    const actions = readFileSync(join(process.cwd(), "src/app/c/[slug]/actions.ts"), "utf8");
    expect(actions).toContain('rpc("delete_contact"');
    expect(actions).toContain('hasPerm(await myPerms(client.id), "excluir_contatos")');
  });
});
