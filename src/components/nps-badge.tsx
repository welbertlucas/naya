// Selo do NPS do contato: aparece em todas as telas onde o contato aparece,
// sempre que ele tiver respondido a pesquisa.
export function NpsBadge({ score, compact = false }: { score: number | null | undefined; compact?: boolean }) {
  if (score === null || score === undefined) return null;
  const cat = score >= 9 ? "promotor" : score >= 7 ? "passivo" : "detrator";
  const cls = { promotor: "bg-ok-soft text-ok", passivo: "bg-warn-soft text-warn", detrator: "bg-bad-soft text-bad" }[cat];
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${cls}`} title={`NPS ${score}: ${cat}`}>
      {compact ? `NPS ${score}` : `NPS ${score} · ${cat}`}
    </span>
  );
}
