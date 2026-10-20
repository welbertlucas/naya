"use client";

import { useEffect, useRef, useState } from "react";
import { filterContacts, type PickableContact } from "@/lib/agenda-ui";
import { Field, inputClass } from "@/components/ui";
import { formatBrPhone } from "@/lib/phone";

const phoneLabel = (p?: string | null) => (p ? formatBrPhone(p) : "");

// Um campo só para o cliente do agendamento: digite para procurar (nome ou telefone) ou cadastre um novo.
// Contato novo só é criado depois de o usuário clicar em "Cadastrar … como novo contato" e confirmar nome e telefone;
// mesmo telefone reaproveita o cadastro que já existe (regra de createAppointment, que não mudou).
export function ContactSearchField({ contacts, truncated = false }: { contacts: PickableContact[]; truncated?: boolean }) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<PickableContact | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const guard = useRef<HTMLInputElement>(null);
  const matches = chosen || creating ? [] : filterContacts(contacts, query);
  const canCreate = !chosen && !creating && query.trim().length >= 2;

  // Sem cliente escolhido nem contato novo confirmado, o envio fica barrado com a explicação em português.
  useEffect(() => {
    guard.current?.setCustomValidity(chosen || (creating && newName.trim()) ? "" : "Escolha um contato da lista ou cadastre um novo.");
  }, [chosen, creating, newName]);

  return (
    <>
      <Field label="Cliente" className="col-span-2">
        {chosen ? (
          <span className="flex items-center justify-between gap-2 rounded-lg border border-accent bg-accent-soft px-3 py-2 text-sm text-accent-ink">
            <span><strong>{chosen.name}</strong>{chosen.phone ? ` · ${phoneLabel(chosen.phone)}` : ""}</span>
            <button type="button" onClick={() => { setChosen(null); setQuery(""); }} className="text-xs underline">trocar</button>
          </span>
        ) : creating ? (
          <span className="flex items-center justify-between gap-2 rounded-lg border border-line bg-ground px-3 py-2 text-sm text-ink">
            <span>Novo contato</span>
            <button type="button" onClick={() => setCreating(false)} className="text-xs text-accent underline">voltar à busca</button>
          </span>
        ) : null}
        {/* Campo que recebe o foco e a mensagem de validação; fica visível só enquanto se procura. */}
        <input
          ref={guard} value={chosen || creating ? "ok" : query} readOnly={!!(chosen || creating)} tabIndex={chosen || creating ? -1 : 0}
          onChange={(e) => setQuery(e.target.value)} placeholder="Digite o nome ou o telefone" autoComplete="off"
          className={chosen || creating ? "sr-only" : inputClass} aria-label="Buscar cliente"
        />
      </Field>

      {chosen && <input type="hidden" name="contact_id" value={chosen.id} />}

      {matches.length > 0 && (
        <ul className="col-span-2 flex flex-col divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface text-sm" aria-label="Contatos encontrados">
          {matches.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setChosen(c)} className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-ground">
                <span className="truncate font-medium">{c.name}</span>
                <span className="shrink-0 text-xs text-muted">{phoneLabel(c.phone)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {canCreate && matches.length === 0 && (
        <p className="col-span-2 text-xs text-muted">
          Nenhum contato encontrado{truncated ? " entre os primeiros da lista; se for um cliente antigo, informe o telefone ao cadastrar (o cadastro existente é reaproveitado)" : ""}.
        </p>
      )}
      {canCreate && (
        <button type="button" onClick={() => { setCreating(true); setNewName(query.trim()); }} className="col-span-2 rounded-lg border border-dashed border-accent px-3 py-1.5 text-left text-sm text-accent hover:bg-accent-soft">
          ＋ Cadastrar “{query.trim()}” como novo contato
        </button>
      )}
      {creating && (
        <>
          <Field label="Nome do novo contato"><input name="new_contact_name" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} required className={inputClass} /></Field>
          <Field label="Telefone (recomendado)"><input name="new_contact_phone" inputMode="tel" placeholder="(11) 99999-9999" className={inputClass} /></Field>
          <p className="col-span-2 text-xs text-muted">O contato só é criado quando você clicar em Agendar. Se o telefone já estiver cadastrado, usamos o cadastro que já existe.</p>
        </>
      )}
    </>
  );
}
