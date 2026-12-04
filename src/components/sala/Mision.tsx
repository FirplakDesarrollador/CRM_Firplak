import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatCompactCurrency, formatPercent, todayISO } from "@/lib/format";
import { elapsedFraction, periodEnd, periodLabel, periodStart, type GoalPeriodType } from "@/lib/goals/periods";
import { getLocale, getT } from "@/lib/i18n/server";
import { loadSalesSummary, type SalesMarket } from "@/lib/sap/sales";
import { NO_FILTERS } from "@/lib/sap/filters";
import { Tr } from "@/components/ui/Tr";
import { Aro, goalTone } from "./Aro";

export type GoalRow = { goal_id: string; user_id: string | null; user_name: string; metric: string; target: number; actual: number };

/** La meta que manda en la sala: la de ventas facturadas (SAP) si existe; si no, la de ventas ganadas. */
export function pickGoalMetric(rows: GoalRow[]) {
  return rows.some((r) => r.metric === "invoiced_amount" && r.target > 0) ? "invoiced_amount" : "won_amount";
}

/** Días hábiles (lunes a viernes) entre dos fechas, ambas incluidas. No descuenta festivos. */
function workdays(from: string, to: string) {
  let n = 0;
  for (let d = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); d <= end; d += 86400000) {
    const w = new Date(d).getUTCDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

const CX = 120, CY = 118, R = 90, BARRIDO = 220;
/** Punto del arco del medidor para una fracción 0–1 (de abajo a la izquierda a abajo a la derecha, por arriba). */
function punto(f: number, r = R) {
  const a = ((200 - BARRIDO * f) * Math.PI) / 180;
  return [CX + r * Math.cos(a), CY - r * Math.sin(a)] as const;
}

/** Medidor de la meta: arco con marcas que se encienden hasta el avance y una marca oliva en el ritmo esperado. */
function Medidor({ pct, elapsed, tone, label }: { pct: number; elapsed: number; tone: string; label: string }) {
  const largo = (2 * Math.PI * R * BARRIDO) / 360;
  const lleno = Math.max(0, Math.min(1, pct));
  const [x0, y0] = punto(0), [x1, y1] = punto(1);
  const arco = `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${R} ${R} 0 1 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  const MARCAS = 44;
  return (
    <svg className="sala-medidor" viewBox="0 0 240 168" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)} aria-label={label}>
      {Array.from({ length: MARCAS + 1 }, (_, i) => {
        const f = i / MARCAS;
        const [ax, ay] = punto(f, R + 13), [bx, by] = punto(f, R + (i % 11 === 0 ? 22 : 18));
        return <line key={i} className="marca" data-on={f <= lleno && lleno > 0 ? "" : undefined} x1={ax.toFixed(1)} y1={ay.toFixed(1)} x2={bx.toFixed(1)} y2={by.toFixed(1)} />;
      })}
      <path className="pista" d={arco} />
      {lleno > 0 && <path className="valor" d={arco} stroke={tone} strokeDasharray={`${(lleno * largo).toFixed(1)} 1000`} />}
      {elapsed > 0 && elapsed < 1 && (() => {
        const [ax, ay] = punto(elapsed, R - 10), [bx, by] = punto(elapsed, R + 10);
        return <line className="ritmo" x1={ax.toFixed(1)} y1={ay.toFixed(1)} x2={bx.toFixed(1)} y2={by.toFixed(1)}><title>{`Ritmo esperado: ${formatPercent(elapsed * 100)}`}</title></line>;
      })()}
      <text x={CX} y={CY + 4} textAnchor="middle" fontSize="38" fontWeight="300" fill="var(--heading)" className="num">{formatPercent(pct * 100)}</text>
    </svg>
  );
}

/**
 * Misión: el cumplimiento de la meta del periodo en un medidor y, al lado, el ritmo del mes en curso con lo facturado
 * en SAP: cuánto va, en cuánto cerraría a este paso y cuánto falta vender por día hábil para llegar a la meta del mes.
 * Con «Todo el equipo» suma el cumplimiento de cada asesor. Sin meta ni ventas de SAP no se muestra.
 */
export async function Mision({ type, start, rows, userId, owner, market = null }: {
  type: GoalPeriodType | null; start: string; rows: GoalRow[]; userId?: string; owner: string | null; market?: SalesMarket;
}) {
  const today = todayISO();
  const monthStart = periodStart("month", today);
  const monthEnd = periodEnd("month", monthStart);
  const supabase = await createClient();
  const [t, locale, month, { data: monthGoals }] = await Promise.all([
    getT(), getLocale(),
    loadSalesSummary(monthStart, today, owner, NO_FILTERS, market).catch(() => null),
    supabase.rpc("goal_progress", { p_period_type: "month", p_period_start: monthStart }),
  ]);
  const metric = pickGoalMetric(rows);
  const ofMetric = rows.filter((r) => r.metric === metric);
  const mine = userId ? ofMetric.find((r) => r.user_id === userId) : undefined;
  const main = type ? mine ?? ofMetric.find((r) => r.user_id === null) : undefined;
  const hasSap = Boolean(month?.loaded_at);
  if (!main && !hasSap) return null;

  const elapsed = type ? elapsedFraction(type, start) : 0;
  const pct = main && main.target > 0 ? main.actual / main.target : 0;
  const tone = goalTone(pct, elapsed);
  const users = type && !userId ? ofMetric.filter((r) => r.user_id && r.target > 0).sort((a, b) => b.actual / b.target - a.actual / a.target) : [];

  // Ritmo del mes en curso, con la facturación de SAP.
  const billed = Number(month?.total ?? 0);
  const done = workdays(monthStart, today), all = workdays(monthStart, monthEnd), left = all - done;
  const projection = done > 0 ? (billed / done) * all : null;
  const monthGoal = ((monthGoals ?? []) as GoalRow[]).find((g) => g.metric === "invoiced_amount" && (userId ? g.user_id === userId : g.user_id === null));
  const monthTarget = monthGoal ? Number(monthGoal.target) : 0;
  const gap = monthTarget - billed;
  const monthName = periodLabel("month", monthStart, locale).split(" ")[0];
  const status = !main ? null : pct >= 1 ? "Meta cumplida" : elapsed >= 1 ? "Meta no cumplida" : elapsed <= 0 ? "Aún no inicia" : pct >= elapsed - 0.0001 ? "A buen ritmo" : "Por debajo del ritmo esperado";

  return (
    <section className="glass p-5" aria-label={t("Meta de ventas")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="eyebrow">
          <Tr>{mine ? "Mi meta de ventas" : "Meta de ventas de la compañía"}</Tr>
          {main && type && <> · <span>{periodLabel(type, start, locale)}</span></>}
        </p>
        <Link href={type ? `/metas?tipo=${type}&inicio=${start}` : "/metas"} className="btn btn-sm btn-ghost"><Tr>Ver metas</Tr> <ArrowRight size={14} /></Link>
      </div>
      <div className={`mt-3 grid items-center gap-x-6 gap-y-4 ${main && hasSap ? "sm:grid-cols-[minmax(0,15.5rem)_minmax(0,1fr)]" : ""}`}>
        {main && (
          <div className="text-center">
            <Medidor pct={pct} elapsed={elapsed} tone={tone} label={t("Cumplimiento")} />
            <p className="-mt-3 text-sm text-ink-2">
              <span className="num font-medium text-ink">{formatCompactCurrency(main.actual)}</span> <Tr>de</Tr> <span className="num">{formatCompactCurrency(main.target)}</span>
            </p>
            <p className="mt-1 text-xs font-medium" style={{ color: tone }}>
              <Tr>{status!}</Tr> · <Tr>{metric === "invoiced_amount" ? "Ventas facturadas (SAP)" : "Ventas ganadas"}</Tr>
            </p>
          </div>
        )}
        {hasSap && (
          <div className="min-w-0 space-y-2.5" data-testid="ritmo-mes">
            <p className="sala-mono"><Tr>Ritmo de</Tr> {monthName} · <Tr>facturación de SAP</Tr></p>
            <p className="sala-fila"><span className="text-sm text-ink-2"><Tr>Facturado en el mes</Tr></span><span className="num text-lg font-medium">{formatCompactCurrency(billed)}</span></p>
            <p className="sala-fila">
              <span className="text-sm text-ink-2"><Tr>Proyección de cierre</Tr></span>
              <span className="num text-lg font-medium" style={monthTarget > 0 && projection !== null ? { color: projection >= monthTarget ? "var(--olive)" : "var(--amber)" } : undefined}>
                {projection === null ? "—" : formatCompactCurrency(projection)}
              </span>
            </p>
            {monthTarget > 0 && (
              <>
                <p className="sala-fila"><span className="text-sm text-ink-2"><Tr>Meta del mes</Tr></span><span className="num text-lg font-medium">{formatCompactCurrency(monthTarget)}</span></p>
                <p className="sala-fila">
                  <span className="text-sm text-ink-2"><Tr>{gap > 0 ? "Necesario por día hábil" : "Meta del mes superada por"}</Tr></span>
                  <span className="num text-lg font-medium">{gap <= 0 ? formatCompactCurrency(-gap) : left > 0 ? formatCompactCurrency(gap / left) : "—"}</span>
                </p>
              </>
            )}
            <p className="text-xs text-muted">
              {done} <Tr>de</Tr> {all} <Tr>días hábiles del mes (lunes a viernes, sin descontar festivos).</Tr>
              {monthTarget <= 0 && <> <Tr>Sin meta de ventas facturadas para este mes.</Tr></>}
            </p>
          </div>
        )}
      </div>
      {users.length > 0 && (
        <ul className="mt-4 grid gap-x-5 gap-y-2.5 border-t border-line pt-4 sm:grid-cols-2 xl:grid-cols-3" aria-label={t("Cumplimiento por asesor")}>
          {users.map((u) => {
            const p = u.actual / u.target;
            return (
              <li key={u.goal_id} className="flex min-w-0 items-center gap-2.5">
                <Aro pct={p} tone={goalTone(p, elapsed)} label={`${u.user_name}: ${formatPercent(p * 100)}`} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{u.user_name}</span>
                  <span className="num block text-xs text-muted">{formatCompactCurrency(u.actual)} <Tr>de</Tr> {formatCompactCurrency(u.target)}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
