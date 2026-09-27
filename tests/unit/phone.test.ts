import { describe, expect, it } from "vitest";
import { isMobile, normalizeBrPhone } from "@/lib/phone";

describe("Telefone brasileiro num formato só", () => {
  it("celular com e sem o nono dígito vira o mesmo número", () => {
    expect(normalizeBrPhone("5511987654321")).toBe("5511987654321");
    expect(normalizeBrPhone("551187654321")).toBe("5511987654321");
  });
  it("aceita máscara, +55, 00 e número sem o 55", () => {
    expect(normalizeBrPhone("+55 (11) 98765-4321")).toBe("5511987654321");
    expect(normalizeBrPhone("0055 11 98765 4321")).toBe("5511987654321");
    expect(normalizeBrPhone("(48) 99123-4567")).toBe("5548991234567");
  });
  it("fixo continua fixo", () => {
    expect(normalizeBrPhone("(11) 3456-7890")).toBe("551134567890");
    expect(isMobile("551134567890")).toBe(false);
    expect(isMobile("5511987654321")).toBe(true);
  });
  it("recusa o que não é telefone brasileiro", () => {
    expect(normalizeBrPhone("")).toBeNull();
    expect(normalizeBrPhone(null)).toBeNull();
    expect(normalizeBrPhone("123")).toBeNull();
    expect(normalizeBrPhone("+1 415 555 0100")).toBeNull();
    expect(normalizeBrPhone("5501987654321")).toBeNull();
    expect(normalizeBrPhone("5511387654321")).toBeNull();
  });
});
