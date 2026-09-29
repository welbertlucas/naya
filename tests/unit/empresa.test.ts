import { describe, expect, it } from "vitest";
import { cleanCep, cleanCnpj, cleanCpf, formatCep, formatCnpj, formatCpf, formatPhone, TIMEZONES } from "@/lib/cnpj";

describe("Dados da empresa", () => {
  it("CNPJ válido com ou sem máscara; dígito errado ou repetido é recusado", () => {
    expect(cleanCnpj("11.222.333/0001-81")).toBe("11222333000181");
    expect(cleanCnpj("11222333000181")).toBe("11222333000181");
    expect(cleanCnpj("11.222.333/0001-82")).toBeNull();
    expect(cleanCnpj("00.000.000/0000-00")).toBeNull();
    expect(cleanCnpj("123")).toBeNull();
    expect(formatCnpj("11222333000181")).toBe("11.222.333/0001-81");
  });
  it("CPF válido com ou sem máscara; dígito errado ou repetido é recusado", () => {
    expect(cleanCpf("529.982.247-25")).toBe("52998224725");
    expect(cleanCpf("52998224725")).toBe("52998224725");
    expect(cleanCpf("529.982.247-26")).toBeNull();
    expect(cleanCpf("111.111.111-11")).toBeNull();
    expect(cleanCpf("123")).toBeNull();
    expect(formatCpf("52998224725")).toBe("529.982.247-25");
  });
  it("CEP e telefone", () => {
    expect(cleanCep("04101-000")).toBe("04101000");
    expect(cleanCep("4101-000")).toBeNull();
    expect(formatCep("04101000")).toBe("04101-000");
    expect(formatPhone("1134567890")).toBe("(11) 3456-7890");
    expect(formatPhone("5511987654321")).toBe("(11) 98765-4321");
  });
  it("os 4 fusos oficiais do Brasil", () => {
    expect(TIMEZONES.map(([k]) => k)).toEqual(["America/Sao_Paulo", "America/Manaus", "America/Rio_Branco", "America/Noronha"]);
  });
});
