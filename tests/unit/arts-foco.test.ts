import { describe, expect, it } from "vitest";
import { cleanContent, EMPTY_CONTENT } from "@/lib/arts";
import { closestFormat } from "@/lib/photo-prep";

describe("ponto de foco da foto", () => {
  it("arte antiga, sem foco salvo, centraliza", () => {
    expect(cleanContent({ headline: "x" }).photoFocus).toEqual({ x: 50, y: 50 });
    expect(EMPTY_CONTENT.photoFocus).toEqual({ x: 50, y: 50 });
  });
  it("limita entre 0 e 100 e ignora lixo", () => {
    expect(cleanContent({ photoFocus: { x: -20, y: 400 } }).photoFocus).toEqual({ x: 0, y: 100 });
    expect(cleanContent({ photoFocus: { x: "a", y: NaN } }).photoFocus).toEqual({ x: 50, y: 50 });
    expect(cleanContent({ photoFocus: 7 }).photoFocus).toEqual({ x: 50, y: 50 });
  });
  it("sugere o formato mais próximo da proporção da foto", () => {
    expect(closestFormat(1080, 1350)).toBe("feed");
    expect(closestFormat(1000, 1000)).toBe("quadrado");
    expect(closestFormat(900, 1600)).toBe("stories");
    expect(closestFormat(1200, 630)).toBe("paisagem");
  });
});
