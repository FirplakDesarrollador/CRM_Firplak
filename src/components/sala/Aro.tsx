/** Aro pequeño de cumplimiento: se llena con el porcentaje (tope visual en 100 %) y lleva la cifra en el centro. */
export function Aro({ pct, tone = "var(--ice)", label }: { pct: number; tone?: string; label: string }) {
  const largo = 2 * Math.PI * 15;
  const lleno = Math.max(0, Math.min(1, pct)) * largo;
  return (
    <svg className="sala-aro" viewBox="0 0 36 36" role="img" aria-label={label}>
      <circle cx="18" cy="18" r="15" stroke="var(--pista)" />
      <circle className="valor" cx="18" cy="18" r="15" stroke={tone} strokeDasharray={`${lleno} ${largo}`} transform="rotate(-90 18 18)" />
      <text x="18" y="21.4" textAnchor="middle" className="num">{Math.round(pct * 100)}</text>
    </svg>
  );
}

/** Color del avance de una meta: cumplida, a buen ritmo o por debajo del ritmo esperado. */
export function goalTone(pct: number, elapsed: number) {
  if (pct >= 1) return "var(--olive)";
  if (elapsed >= 1) return "var(--danger)";
  if (elapsed <= 0 || pct >= elapsed - 0.0001) return "var(--ice)";
  return "var(--amber)";
}
