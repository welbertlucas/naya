import { describe, expect, it } from "vitest";
import { ownMediaUrl } from "@/lib/media";

const base = "https://abc.supabase.co";
const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const url = (client: string, file: string) => `${base}/storage/v1/object/public/midias/${client}/${file}`;

describe("imagens dos modelos e respostas rápidas", () => {
  it("aceita só imagem da pasta da própria empresa", () => {
    expect(ownMediaUrl(url(A, "9f0c-1a.png"), A, base)).toBe(url(A, "9f0c-1a.png"));
    expect(ownMediaUrl(url(A, "foto.jpeg"), A, base)).not.toBeNull();
    expect(ownMediaUrl(url(B, "foto.png"), A, base)).toBeNull(); // outra empresa
    expect(ownMediaUrl("https://site-qualquer.com/foto.png", A, base)).toBeNull(); // link de fora
    expect(ownMediaUrl(url(A, "../outra/foto.png"), A, base)).toBeNull();
    expect(ownMediaUrl(url(A, "arquivo.pdf"), A, base)).toBeNull();
    expect(ownMediaUrl("", A, base)).toBeNull();
    expect(ownMediaUrl(null, A, base)).toBeNull();
  });
});
