"use client";

import { useState } from "react";
import { inputClass } from "@/components/ui";

type Address = { cep: string; street: string; street_number: string; complement: string; neighborhood: string; city: string };

// Endereço com busca pelo CEP (ViaCEP, grátis): digitou o CEP, rua, bairro e cidade aparecem sozinhos.
export function AddressFields({ initial, disabled, cityLabel = "Cidade (usada na previsão do tempo)" }: { initial: Address; disabled?: boolean; cityLabel?: string }) {
  const [a, setA] = useState(initial);
  const [status, setStatus] = useState("");
  const set = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement>) => setA({ ...a, [k]: e.target.value });

  async function lookup(raw: string) {
    const cep = raw.replace(/\D/g, "");
    if (cep.length !== 8) return;
    setStatus("Buscando o endereço…");
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const j = (await r.json()) as { erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string };
      if (j.erro) return setStatus("CEP não encontrado. Preencha o endereço à mão.");
      setA((x) => ({ ...x, street: j.logradouro || x.street, neighborhood: j.bairro || x.neighborhood, city: j.localidade ? `${j.localidade}, ${j.uf}` : x.city }));
      setStatus("Endereço preenchido pelo CEP. Confira e complete o número.");
    } catch {
      setStatus("Não consegui buscar o CEP agora. Preencha à mão.");
    }
  }

  const field = (k: keyof Address, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, className = "") => (
    <label className={`flex flex-col gap-1 text-xs text-muted ${className}`}>
      {label}
      <input name={k} value={a[k]} onChange={set(k)} disabled={disabled} className={inputClass} {...extra} />
    </label>
  );

  return (
    <div className="grid grid-cols-2 gap-3 sm:col-span-2 sm:grid-cols-6">
      {field("cep", "CEP", { inputMode: "numeric", placeholder: "00000-000", maxLength: 9, onBlur: (e) => lookup(e.target.value) }, "col-span-1 sm:col-span-2")}
      {field("street", "Endereço (rua, avenida)", {}, "col-span-2 sm:col-span-4")}
      {field("street_number", "Número", {}, "sm:col-span-1")}
      {field("complement", "Complemento", { placeholder: "sala, andar…" }, "sm:col-span-2")}
      {field("neighborhood", "Bairro", {}, "col-span-2 sm:col-span-3")}
      {field("city", cityLabel, { placeholder: "Cidade, UF" }, "col-span-2 sm:col-span-6")}
      {status && <p className="col-span-2 text-xs text-muted sm:col-span-6" role="status">{status}</p>}
    </div>
  );
}
