"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { slotAvailability } from "@/app/c/[slug]/actions";
import { outsideHours, type NoSlotsReason } from "@/lib/agenda-ui";
import { Field, inputClass } from "@/components/ui";
import type { Slot } from "@/lib/booking";

type Offering = { id: string; name: string; duration_min: number | null };
type Professional = { id: string; name: string };

// Serviço, profissional e dia + os horários livres de verdade (mesma conta da página pública), num grid clicável.
// Continua dando para digitar a hora direto, para um bloqueio manual sem serviço ou fora do horário de atendimento.
export function SlotPicker({ slug, offerings, professionals, defaultDay, hours }: { slug: string; offerings: Offering[]; professionals: Professional[]; defaultDay: string; hours?: { days: number[]; open: string; close: string } }) {
  const [offeringId, setOfferingId] = useState("");
  const [day, setDay] = useState(defaultDay);
  const [professionalId, setProfessionalId] = useState(""); // "" = qualquer um livre (só filtra a lista; some ao clicar um horário)
  const [time, setTime] = useState("");
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [reason, setReason] = useState<NoSlotsReason | null>(null);
  const [pending, start] = useTransition();
  const proRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    let current = true; // ignora resposta de uma consulta que já foi trocada por outra
    start(async () => {
      const r = offeringId && day ? await slotAvailability(slug, offeringId, day, professionalId) : null;
      if (!current) return;
      setSlots(r?.slots ?? null);
      setReason(r?.reason ?? null);
    });
    return () => { current = false; };
  }, [offeringId, day, professionalId, slug]);

  // Sem profissional definido o envio fica barrado, com o motivo dito em português (não a mensagem padrão do navegador).
  useEffect(() => {
    proRef.current?.setCustomValidity(professionalId ? "" : "Escolha o profissional ou clique em um horário livre.");
  }, [professionalId]);

  const pick = (s: Slot) => { setTime(s.time); if (s.professionalId) setProfessionalId(s.professionalId); };
  const free = (slots ?? []).filter((s): s is Slot & { professionalId: string } => !s.held && !!s.professionalId);
  const duration = offerings.find((o) => o.id === offeringId)?.duration_min ?? null;
  const outside = hours && time ? outsideHours(hours, day, time, duration) : null;
  const proName = professionals.find((p) => p.id === professionalId)?.name;

  return (
    <>
      <Field label="Serviço" className="col-span-2">
        <select name="offering_id" value={offeringId} onChange={(e) => { setOfferingId(e.target.value); setTime(""); }} className={inputClass}>
          <option value="">—</option>
          {offerings.map((o) => <option key={o.id} value={o.id}>{o.name}{o.duration_min ? ` (${o.duration_min} min)` : ""}</option>)}
        </select>
      </Field>
      <Field label="Profissional" className="col-span-2">
        <select ref={proRef} name="professional_id" required value={professionalId} onChange={(e) => { setProfessionalId(e.target.value); setTime(""); }} className={inputClass}>
          <option value="">{offeringId ? "Qualquer um livre (ver todos os horários)" : "Escolha o profissional"}</option>
          {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <span className="text-xs text-muted">
          {professionalId
            ? `Profissional: ${proName ?? ""}. Escolha “Qualquer um livre” para ver os horários de todos.`
            : offeringId && free.length ? "Falta definir o profissional: clique em um horário livre abaixo (ele já escolhe quem atende) ou selecione na lista." : "Falta definir o profissional para poder agendar."}
        </span>
      </Field>
      <Field label="Data"><input type="date" name="day" required value={day} onChange={(e) => { setDay(e.target.value); setTime(""); }} className={inputClass} /></Field>
      <Field label="Hora"><input type="time" name="time" required value={time} onChange={(e) => setTime(e.target.value)} className={inputClass} /></Field>
      {outside && <p role="status" className="col-span-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">⚠ {outside} Você pode agendar mesmo assim (por exemplo, para um bloqueio).</p>}
      {!offeringId && <p className="col-span-2 text-xs text-muted">👆 Escolha o serviço acima para ver os horários livres (ou digite a hora direto, para um bloqueio manual).</p>}
      {offeringId && day && (
        <div className="col-span-2 flex flex-col gap-1.5">
          <span className="text-xs text-muted">
            {pending ? "Vendo os horários livres…" : free.length ? "Horários livres (clique para preencher):" : reason?.message ?? "Sem horário livre nesse dia para esse serviço/profissional. Tente outro dia ou outro profissional."}
          </span>
          {free.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {free.map((s) => (
                <button key={`${s.time}-${s.professionalId}`} type="button" onClick={() => pick(s)}
                  className={`rounded-lg border px-2.5 py-1 text-xs ${time === s.time && professionalId === s.professionalId ? "border-accent bg-accent-soft text-accent-ink" : "border-line bg-surface hover:border-accent/50"}`}>
                  {s.time}{!professionalId ? ` · ${professionals.find((p) => p.id === s.professionalId)?.name ?? ""}` : ""}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
