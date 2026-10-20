"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { dayAvailabilityAction } from "@/app/c/[slug]/actions";
import { Field, inputClass } from "@/components/ui";
import { outsideRule, ruleFor, type Schedule } from "@/lib/schedule-rules";
import type { DayAvailability, DayGroup } from "@/lib/day-availability";

type Offering = { id: string; name: string; duration_min: number | null };
type Professional = { id: string; name: string };

const dayShort = (day: string) => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day.slice(8)}/${day.slice(5, 7)}` : "");

// Serviço, profissional e dia + os horários livres de verdade (mesma conta da página pública), por profissional.
// Sem escolher nada já mostra o dia inteiro ("Todos os serviços", "Todos os profissionais"); clicar num horário preenche
// hora e profissional. Continua dando para digitar a hora direto, para um bloqueio manual sem serviço ou fora do expediente.
export function SlotPicker({ slug, offerings, professionals, defaultDay, schedule }: { slug: string; offerings: Offering[]; professionals: Professional[]; defaultDay: string; schedule?: Schedule }) {
  const [offeringId, setOfferingId] = useState(""); // "" = todos os serviços
  const [day, setDay] = useState(defaultDay);
  const [professionalId, setProfessionalId] = useState(""); // "" = todos os profissionais (só filtra a lista; o horário clicado define quem atende)
  const [time, setTime] = useState("");
  const [result, setResult] = useState<DayAvailability | null>(null);
  const [choose, setChoose] = useState<{ id: string; name: string }[] | null>(null); // horário que cabe em mais de um serviço
  const [pending, start] = useTransition();
  const proRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    let current = true; // ignora resposta de uma consulta que já foi trocada por outra
    start(async () => {
      const r = day ? await dayAvailabilityAction(slug, offeringId, day, professionalId) : null;
      if (current) setResult(r);
    });
    return () => { current = false; };
  }, [offeringId, day, professionalId, slug]);

  // Sem profissional definido o envio fica barrado, com o motivo dito em português (não a mensagem padrão do navegador).
  useEffect(() => {
    proRef.current?.setCustomValidity(professionalId ? "" : "Escolha o profissional ou clique em um horário livre.");
  }, [professionalId]);

  const pick = (g: DayGroup, s: DayGroup["slots"][number]) => {
    setTime(s.time);
    setProfessionalId(g.professionalId);
    if (!offeringId && s.offerings.length === 1) { setOfferingId(s.offerings[0].id); setChoose(null); }
    else if (!offeringId && s.offerings.length > 1) setChoose(s.offerings);
    else setChoose(null);
  };

  const groups = result?.groups ?? [];
  const duration = offerings.find((o) => o.id === offeringId)?.duration_min ?? null;
  const outside = schedule && time && /^\d{4}-\d{2}-\d{2}$/.test(day) ? outsideRule(ruleFor(schedule, day), day, time, duration) : null;
  const proName = professionals.find((p) => p.id === professionalId)?.name;

  return (
    <>
      <Field label="Serviço" className="col-span-2">
        <select name="offering_id" value={offeringId} onChange={(e) => { setOfferingId(e.target.value); setTime(""); setChoose(null); }} className={inputClass}>
          <option value="">Todos os serviços</option>
          {offerings.map((o) => <option key={o.id} value={o.id}>{o.name}{o.duration_min ? ` (${o.duration_min} min)` : ""}</option>)}
        </select>
      </Field>
      <Field label="Profissional" className="col-span-2">
        <select ref={proRef} name="professional_id" required value={professionalId} onChange={(e) => { setProfessionalId(e.target.value); setTime(""); setChoose(null); }} className={inputClass}>
          <option value="">Todos os profissionais</option>
          {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <span className="text-xs text-muted">
          {professionalId
            ? `Profissional: ${proName ?? ""}. Escolha “Todos os profissionais” para ver os horários de todos.`
            : groups.length ? "Falta definir o profissional: clique em um horário livre abaixo (ele já escolhe quem atende) ou selecione na lista." : "Falta definir o profissional para poder agendar."}
        </span>
      </Field>
      <Field label="Data"><input type="date" name="day" required value={day} onChange={(e) => { setDay(e.target.value); setTime(""); setChoose(null); }} className={inputClass} /></Field>
      <Field label="Hora"><input type="time" name="time" required value={time} onChange={(e) => setTime(e.target.value)} className={inputClass} /></Field>
      {outside && <p role="status" className="col-span-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">⚠ {outside} Você pode agendar mesmo assim (por exemplo, para um bloqueio).</p>}

      {day && (
        <div className="col-span-2 flex flex-col gap-2 rounded-lg border border-line bg-ground p-3" aria-live="polite">
          <span className="text-xs font-medium text-ink">
            Horários livres em {dayShort(day)}
            <span className="font-normal text-muted"> · {offeringId ? offerings.find((o) => o.id === offeringId)?.name : "todos os serviços"} · {professionalId ? proName : "todos os profissionais"}</span>
          </span>
          {pending && !result && <span className="text-xs text-muted">Vendo os horários livres…</span>}
          {result && !groups.length && !pending && <span className="text-xs text-muted">{result.reason?.message ?? "Sem horário livre nesse dia. Tente outro dia ou outro profissional."}</span>}
          {groups.map((g) => (
            <div key={g.professionalId} className={`flex flex-col gap-1 ${pending ? "opacity-60" : ""}`}>
              <span className="text-xs font-medium text-muted">{g.name}</span>
              <div className="flex flex-wrap gap-1.5">
                {g.slots.map((s) => {
                  const on = time === s.time && professionalId === g.professionalId;
                  return (
                    <button key={s.time} type="button" onClick={() => pick(g, s)} aria-pressed={on}
                      title={!offeringId && s.offerings.length > 1 ? `Cabe: ${s.offerings.map((o) => o.name).join(", ")}` : undefined}
                      className={`rounded-lg border px-2.5 py-1 text-xs ${on ? "border-accent bg-accent-soft text-accent-ink" : "border-line bg-surface hover:border-accent/50"}`}>
                      {s.time}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {choose && (
            <div className="flex flex-col gap-1 border-t border-line pt-2">
              <span className="text-xs text-muted">Qual serviço em {time}? (Cabe mais de um.)</span>
              <div className="flex flex-wrap gap-1.5">
                {choose.map((o) => (
                  <button key={o.id} type="button" onClick={() => { setOfferingId(o.id); setChoose(null); }} className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs hover:border-accent/50">{o.name}</button>
                ))}
              </div>
            </div>
          )}
          {groups.length > 0 && !offeringId && !choose && <span className="text-xs text-muted">Sem escolher o serviço, o horário é salvo sem serviço (bloqueio ou horário avulso).</span>}
        </div>
      )}
    </>
  );
}
