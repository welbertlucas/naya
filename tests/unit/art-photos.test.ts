import { describe, expect, it } from "vitest";
import { ORPHAN_DELETE_DAYS, pickOrphans } from "@/lib/art-photos";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-01T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const C = "11111111-1111-1111-1111-111111111111";

describe("limpeza das fotos do criador de artes", () => {
  it("apaga só foto antiga que ninguém usa", () => {
    const files = [
      { path: `${C}/velha-sem-uso.jpg`, createdAt: ago(90) },
      { path: `${C}/velha-em-uso.jpg`, createdAt: ago(90) },
      { path: `${C}/nova-sem-uso.jpg`, createdAt: ago(5) },
    ];
    const orphans = pickOrphans(files, [`${C}/velha-em-uso.jpg`], NOW, ORPHAN_DELETE_DAYS).map((f) => f.path);
    expect(orphans).toEqual([`${C}/velha-sem-uso.jpg`]);
  });
  it("respeita o prazo exato: 59 dias fica, 60 dias sai", () => {
    expect(pickOrphans([{ path: `${C}/a.jpg`, createdAt: ago(59) }], [], NOW, 60)).toHaveLength(0);
    expect(pickOrphans([{ path: `${C}/a.jpg`, createdAt: ago(60) }], [], NOW, 60)).toHaveLength(1);
  });
  it("conta como em uso a referência por endereço público completo", () => {
    const refs = [`https://x.supabase.co/storage/v1/object/public/artes/${C}/b.jpg`];
    expect(pickOrphans([{ path: `${C}/b.jpg`, createdAt: ago(200) }], refs, NOW, 60)).toHaveLength(0);
  });
  it("uma foto com o mesmo final de nome em outra pasta não protege a de outra empresa", () => {
    const other = "22222222-2222-2222-2222-222222222222";
    const refs = [`${other}/c.jpg`];
    expect(pickOrphans([{ path: `${C}/c.jpg`, createdAt: ago(200) }], refs, NOW, 60)).toHaveLength(1);
  });
  it("sem fotos ou sem referências não quebra", () => {
    expect(pickOrphans([], [], NOW, 60)).toEqual([]);
  });
});
