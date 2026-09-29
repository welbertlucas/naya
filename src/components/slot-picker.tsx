"use client";

import { useEffect, useState, useTransition } from "react";
import { availableSlots } from "@/app/c/[slug]/actions";
import { Field, inputClass } from "@/components/ui";
import type { Slot } from "@/lib/booking";

type Offering = { id: string; name: string; duration_min: number | null };
type Professional = { id: string; name: string };

// Serviço, profissional e dia + os horários livres de verdade (mesma conta da página pública), num grid clicável.
// Continua dando para digitar a hora direto, para um bloqueio manual sem serviço ou fora do horário de atendimento.
export function SlotPicker({ slug, offerings, professionals, defaultDay }: { slug: string; offerings: Offering[]; professionals: Professional[]; defaultDay: string }) {
  const [offeringId, setOfferingId] = useState("");
  const [day, setDay] = useState(defaultDay);
  const [professionalId, setProfessionalId] = useState(""); // "" = qualquer um livre (só filtra a lista; some ao clicar um horário)
  const [time, setTime] = useState("");
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    start(async () => setSlots(offeringId && day ? await availableSlots(slug, offeringId, day, professionalId) : null));
  }, [offeringId, day, professionalId, slug]);

  const pick = (s: Slot) => { setTime(s.time); if (s.professionalId) setProfessionalId(s.professionalId); };
  const free = (slots ?? []).filter((s): s is Slot & { professionalId: string } => !s.held && !!s.professionalId);

  return (
    <>
      <Field label="Serviço" className="col-span-2">
        <select name="offering_id" value={offeringId} onChange={(e) => { setOfferingId(e.target.value); setTime(""); }} className={inputClass}>
          <option value="">—</option>
          {offerings.map((o) => <option key={o.id} value={o.id}>{o.name}{o.duration_min ? ` (${o.duration_min} min)` : ""}</option>)}
        </select>
      </Field>
      <Field label="Profissional" className="col-span-2">
        <select name="professional_id" required value={professionalId} onChange={(e) => { setProfessionalId(e.target.value); setTime(""); }} className={inputClass}>
          <option value="" disabled>{offeringId ? "Qualquer um livre" : "Escolha o serviço primeiro"}</option>
          {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      <Field label="Data"><input type="date" name="day" required value={day} onChange={(e) => { setDay(e.target.value); setTime(""); }} className={inputClass} /></Field>
      <Field label="Hora"><input type="time" name="time" required value={time} onChange={(e) => setTime(e.target.value)} className={inputClass} /></Field>
      {!offeringId && <p className="col-span-2 text-xs text-muted">👆 Escolha o serviço acima para ver os horários livres (ou digite a hora direto, para um bloqueio manual).</p>}
      {offeringId && day && (
        <div className="col-span-2 flex flex-col gap-1.5">
          <span className="text-xs text-muted">
            {pending ? "Vendo os horários livres…" : free.length ? "Horários livres (clique para preencher):" : "Sem horário livre nesse dia para esse serviço/profissional."}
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
