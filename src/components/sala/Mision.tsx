import { Suspense, useId } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatCompactCurrency, formatCompactUsd, formatNumber, formatPercent, todayISO } from "@/lib/format";
import { elapsedFraction, periodEnd, periodLabel, periodStart, type GoalPeriodType } from "@/lib/goals/periods";
import { getLocale, getT } from "@/lib/i18n/server";
import { loadSalesSummary, type SalesMarket } from "@/lib/sap/sales";
import { NO_FILTERS } from "@/lib/sap/filters";
import { can } from "@/lib/permissions";
import { getCurrentUser } from "@/lib/session";
import type { Currency } from "@/lib/sap/currency";
import { Tr } from "@/components/ui/Tr";
import { Aro, goalTone } from "./Aro";

export type GoalRow = {
  goal_id: string; user_id: string | null; user_name: string; metric: string; target: number; actual: number;
  /**
   * Una meta en USD es la del mercado internacional: `target` y `actual` van en dólares. Su lectura en pesos es
   * `target_cop` (la meta por la TRM de presupuesto del año, `budget_rate`) contra `actual_cop` (lo facturado en pesos).
   */
  currency?: "COP" | "USD"; target_cop?: number | null; actual_cop?: number | null; budget_rate?: number | null;
};

/**
 * La meta de una persona (o de la compañía) que aplica al mercado elegido: en el internacional, la que está en USD;
 * en los demás, la que está en pesos. Si solo tiene una, esa.
 */
export function goalFor<T extends GoalRow>(rows: T[], market: SalesMarket): T | undefined {
  const usd = rows.find((r) => r.currency === "USD"), cop = rows.find((r) => r.currency !== "USD");
  return market === "international" ? usd ?? cop : cop ?? usd;
}

/** Cómo se lee una meta: en su moneda o, si es en USD y se eligieron pesos, a la TRM de presupuesto. */
function reading(g: GoalRow, currency: Currency) {
  const inCop = g.currency === "USD" && currency === "COP" && g.target_cop !== null && g.target_cop !== undefined;
  return inCop ? { actual: Number(g.actual_cop ?? 0), target: Number(g.target_cop), fmt: formatCompactCurrency, usd: false }
    : { actual: g.actual, target: g.target, fmt: g.currency === "USD" ? formatCompactUsd : formatCompactCurrency, usd: g.currency === "USD" };
}

type ForecastBundle = {
  days: { invoiced: number; orders: number; deliveries: number; opportunities: number; projected: number }[];
  breakdown: { dimension: string; invoiced: number; backlog: number; opportunities: number; projected: number }[];
};

/**
 * Con cuánto cierra el mes: el pronóstico de la página Pronóstico (lo facturado, más los pedidos y entregas por
 * facturar, las oportunidades abiertas y la proyección estadística), para la misma persona y el mismo mercado.
 * Va aparte porque su consulta es la más lenta de la tarjeta: el resto se muestra sin esperarla.
 */
async function CloseForecast({ monthStart, owner, market, usd, billedUsd, target }: {
  monthStart: string; owner: string | null; market: SalesMarket;
  /** Se lee en dólares: lo facturado va a la TRM de cada factura (`billedUsd`) y lo que falta, a la TRM de hoy. */
  usd: boolean; billedUsd: number; target: number;
}) {
  const [user, supabase] = await Promise.all([getCurrentUser(), createClient()]);
  const seesAll = Boolean(user) && (user!.access.isAdmin || can(user!.access, "opportunities", "view_all"));
  const person = owner ?? (seesAll ? null : user?.id ?? null);
  const [{ data }, rate] = await Promise.all([
    supabase.rpc("forecast_real_bundle", {
      p_period_type: "month", p_period_start: monthStart, ...(person ? { p_user: person } : {}),
      ...(market ? { p_market: market === "international" ? "internacional" : "nacional" } : {}),
    }),
    usd ? supabase.rpc("exchange_rate_on", { p_currency: "USD" }).then((r) => Number(r.data ?? 0)) : Promise.resolve(0),
  ]);
  const bundle = data as unknown as ForecastBundle | null;
  let value: number | null = null;
  if (bundle) {
    // Sin mercado, el total del periodo (el titular de Pronóstico); con mercado, su parte en la composición.
    const parts = market
      ? bundle.breakdown.filter((r) => r.dimension === "channel").map((r) => ({ invoiced: Number(r.invoiced), rest: Number(r.backlog) + Number(r.opportunities) + Number(r.projected) }))
      : bundle.days.map((r) => ({ invoiced: Number(r.invoiced), rest: Number(r.orders) + Number(r.deliveries) + Number(r.opportunities) + Number(r.projected) }));
    const invoiced = parts.reduce((n, r) => n + r.invoiced, 0), rest = parts.reduce((n, r) => n + r.rest, 0);
    value = !usd ? invoiced + rest : rate > 0 ? billedUsd + rest / rate : null;
  }
  const href = `/pronostico?${new URLSearchParams({ tipo: "month", inicio: monthStart, ...(market ? { mercado: market === "international" ? "internacional" : "nacional" } : {}) })}`;
  return (
    <Link href={href} className="num text-lg font-medium hover:underline" data-testid="pronostico-cierre"
      style={target > 0 && value !== null ? { color: value >= target ? "var(--olive)" : "var(--amber)" } : undefined}>
      {value === null ? "—" : (usd ? formatCompactUsd : formatCompactCurrency)(value)}
    </Link>
  );
}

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
export function Medidor({ pct, elapsed, tone, label }: { pct: number; elapsed: number; tone: string; label: string }) {
  const largo = (2 * Math.PI * R * BARRIDO) / 360;
  const lleno = Math.max(0, Math.min(1, pct));
  const [x0, y0] = punto(0), [x1, y1] = punto(1);
  const arco = `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${R} ${R} 0 1 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  const MARCAS = 80;
  const luz = useId();
  return (
    <svg className="sala-medidor" viewBox="0 0 240 168" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)} aria-label={label}>
      <defs>
        <linearGradient id={luz} x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#348bc9" />
          <stop offset="0.6" stopColor="#86d7ff" />
          <stop offset="1" stopColor={tone} />
        </linearGradient>
      </defs>
      <path className="sala-escala" d={arco} transform="translate(120 118) scale(.85) translate(-120 -118)" />
      {Array.from({ length: MARCAS + 1 }, (_, i) => {
        const f = i / MARCAS;
        const [ax, ay] = punto(f, R + 13), [bx, by] = punto(f, R + (i % 4 === 0 ? 22 : 17));
        return <line key={i} className="marca" data-on={f <= lleno && lleno > 0 ? "" : undefined} x1={ax.toFixed(1)} y1={ay.toFixed(1)} x2={bx.toFixed(1)} y2={by.toFixed(1)} />;
      })}
      <path className="pista" d={arco} />
      {lleno > 0 && <path className="valor" d={arco} stroke={`url(#${luz})`} strokeDasharray={`${(lleno * largo).toFixed(1)} 1000`} />}
      {elapsed > 0 && elapsed < 1 && (() => {
        const [ax, ay] = punto(elapsed, R - 10), [bx, by] = punto(elapsed, R + 10);
        return <line className="ritmo" x1={ax.toFixed(1)} y1={ay.toFixed(1)} x2={bx.toFixed(1)} y2={by.toFixed(1)}><title>{`Ritmo esperado: ${formatPercent(elapsed * 100)}`}</title></line>;
      })()}
      <text x={CX} y={CY + 4} textAnchor="middle" fontSize="42" fontWeight="300" fill="var(--heading)" className="num">{formatPercent(pct * 100)}</text>
    </svg>
  );
}

/**
 * Misión: el cumplimiento de la meta del periodo en un medidor y, al lado, el ritmo del mes en curso con lo facturado
 * en SAP: cuánto va, en cuánto cerraría a este paso y cuánto falta vender por día hábil para llegar a la meta del mes.
 * Con «Todo el equipo» suma el cumplimiento de cada asesor. Sin meta ni ventas de SAP no se muestra.
 */
export async function Mision({ type, start, rows, userId, owner, market = null, currency = "COP" }: {
  type: GoalPeriodType | null; start: string; rows: GoalRow[]; userId?: string; owner: string | null; market?: SalesMarket;
  /** Moneda elegida para el mercado internacional. */
  currency?: Currency;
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
  const intl = market === "international";
  // La meta que aplica al mercado: en el internacional, la que está en USD. La de la compañía fuera del
  // internacional es siempre la de pesos (la de USD es solo del exterior).
  const mine = userId ? goalFor(ofMetric.filter((r) => r.user_id === userId), market) : undefined;
  const company = goalFor(ofMetric.filter((r) => r.user_id === null && (intl || r.currency !== "USD")), market);
  const main = type ? mine ?? company : undefined;
  const hasSap = Boolean(month?.loaded_at);
  if (!main && !hasSap) return null;

  const elapsed = type ? elapsedFraction(type, start) : 0;
  const read = main ? reading(main, currency) : null;
  const pct = read && read.target > 0 ? read.actual / read.target : 0;
  const tone = goalTone(pct, elapsed);
  // Cada asesor, con la meta que aplica al mercado y siempre en la moneda de su meta: al del exterior se le mide en
  // dólares aunque arriba se lean pesos, para que la tasa de cambio no le cumpla ni le incumpla la meta.
  const users = type && !userId
    ? [...new Set(ofMetric.filter((r) => r.user_id).map((r) => r.user_id!))]
        .map((id) => goalFor(ofMetric.filter((r) => r.user_id === id), market)!)
        .filter((r) => r.target > 0 && (!intl || r.currency === "USD" || !ofMetric.some((x) => x.currency === "USD")))
        .sort((a, b) => b.actual / b.target - a.actual / a.target)
    : [];
  // Meta en USD: sus dos lecturas y la TRM promedio a la que se ha facturado, frente a la de presupuesto.
  const usdGoal = main?.currency === "USD" ? main : null;
  const pctUsd = usdGoal && usdGoal.target > 0 ? usdGoal.actual / usdGoal.target : null;
  const pctCop = usdGoal && usdGoal.target_cop ? Number(usdGoal.actual_cop ?? 0) / usdGoal.target_cop : null;
  const avgRate = usdGoal && usdGoal.actual > 0 ? Number(usdGoal.actual_cop ?? 0) / usdGoal.actual : null;

  // Ritmo del mes en curso, con la facturación de SAP.
  // En el mercado internacional va en la moneda elegida (en dólares, si hay TRM para el mes).
  const paceUsd = intl && currency === "USD" && Number(month?.usd_gaps?.cur ?? 1) === 0;
  const money = paceUsd ? formatCompactUsd : formatCompactCurrency;
  const billed = Number((paceUsd ? month?.total_usd : month?.total) ?? 0);
  const done = workdays(monthStart, today), all = workdays(monthStart, monthEnd), left = all - done;
  // La meta del mes que aplica al mercado: la del exterior es la que está en USD; fuera de él, la de pesos.
  const monthGoal = goalFor(((monthGoals ?? []) as GoalRow[]).filter((g) => g.metric === "invoiced_amount" && (userId ? g.user_id === userId : g.user_id === null)
    && (intl ? g.currency === "USD" : g.currency !== "USD")), market);
  // En la moneda en que se lee el ritmo: una meta en USD leída en pesos va a la TRM de presupuesto.
  const monthTarget = !monthGoal ? 0 : monthGoal.currency === "USD" && !paceUsd ? Number(monthGoal.target_cop ?? 0) : Number(monthGoal.target);
  const gap = monthTarget - billed;
  const monthName = periodLabel("month", monthStart, locale).split(" ")[0];
  const status = !main ? null : pct >= 1 ? "Meta cumplida" : elapsed >= 1 ? "Meta no cumplida" : elapsed <= 0 ? "Aún no inicia" : pct >= elapsed - 0.0001 ? "A buen ritmo" : "Por debajo del ritmo esperado";

  return (
    <section className="glass sala-mision min-w-0 p-5" aria-label={t("Meta de ventas")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="eyebrow">
          <Tr>{mine ? "Mi meta de ventas" : usdGoal ? "Meta del mercado internacional" : "Meta de ventas de la compañía"}</Tr>
          {main && type && <> · <span>{periodLabel(type, start, locale)}</span></>}
        </p>
        <Link href={type ? `/metas?tipo=${type}&inicio=${start}` : "/metas"} className="btn btn-sm btn-ghost"><Tr>Ver metas</Tr> <ArrowRight size={14} /></Link>
      </div>
      <div className={`mt-3 grid items-center gap-x-6 gap-y-4 ${main && hasSap ? "sm:grid-cols-[minmax(0,15.5rem)_minmax(0,1fr)]" : ""}`}>
        {main && (
          <div className="text-center">
            <Medidor pct={pct} elapsed={elapsed} tone={tone} label={t("Cumplimiento")} />
            <p className="-mt-3 text-sm text-ink-2">
              <span className="num font-medium text-ink">{read!.fmt(read!.actual)}</span> <Tr>de</Tr> <span className="num">{read!.fmt(read!.target)}</span>
            </p>
            <p className="mt-1 text-xs font-medium" style={{ color: tone }}>
              <Tr>{status!}</Tr> · <Tr>{metric === "invoiced_amount" ? "Ventas facturadas (SAP)" : "Ventas ganadas"}</Tr>
            </p>
            {usdGoal && (pctUsd !== null && pctCop !== null ? (
              <p className="mt-2 text-xs text-muted" data-testid="meta-usd-cop">
                <Tr>Cumplimiento</Tr> <b className="num font-medium text-ink">{formatPercent(pctUsd * 100)}</b> <Tr>en USD y</Tr> <b className="num font-medium text-ink">{formatPercent(pctCop * 100)}</b> <Tr>en COP</Tr>
                {avgRate !== null && <> · <Tr>TRM promedio facturada</Tr> <span className="num">{formatNumber(Math.round(avgRate))}</span> <Tr>frente a</Tr> <span className="num">{formatNumber(Number(usdGoal.budget_rate))}</span> <Tr>de presupuesto</Tr></>}
              </p>
            ) : (
              <p className="mt-2 text-xs text-muted" data-testid="meta-usd-cop"><Tr>Falta la TRM de presupuesto de este año para leer esta meta en pesos; se define en Metas.</Tr></p>
            ))}
          </div>
        )}
        {hasSap && (
          <div className="sala-ritmo min-w-0 space-y-2.5" data-testid="ritmo-mes">
            <p className="sala-mono"><Tr>Ritmo de</Tr> {monthName} · <Tr>facturación de SAP</Tr></p>
            <p className="sala-fila"><span className="text-sm text-ink-2"><Tr>Facturado en el mes</Tr></span><span className="num text-lg font-medium">{money(billed)}</span></p>
            <p className="sala-fila">
              <span className="text-sm text-ink-2"><Tr>Pronóstico de cierre</Tr></span>
              <Suspense fallback={<span className="skeleton h-6 w-20" aria-hidden />}>
                <CloseForecast monthStart={monthStart} owner={owner} market={market} usd={paceUsd} billedUsd={billed} target={monthTarget} />
              </Suspense>
            </p>
            {monthTarget > 0 && (
              <>
                <p className="sala-fila"><span className="text-sm text-ink-2"><Tr>Meta del mes</Tr></span><span className="num text-lg font-medium">{money(monthTarget)}</span></p>
                <p className="sala-fila">
                  <span className="text-sm text-ink-2"><Tr>{gap > 0 ? "Necesario por día hábil" : "Meta del mes superada por"}</Tr></span>
                  <span className="num text-lg font-medium">{gap <= 0 ? money(-gap) : left > 0 ? money(gap / left) : "—"}</span>
                </p>
              </>
            )}
            <p className="text-xs text-muted">
              <Tr>Pronóstico de cierre: lo facturado, más pedidos y entregas por facturar, oportunidades y proyección estadística.</Tr>{" "}
              {done} <Tr>de</Tr> {all} <Tr>días hábiles del mes (lunes a viernes, sin descontar festivos).</Tr>
              {monthTarget <= 0 && <> <Tr>{intl ? "Sin meta del exterior (en USD) para este mes." : "Sin meta de ventas facturadas para este mes."}</Tr></>}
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
                  <span className="num block text-xs text-muted">{(u.currency === "USD" ? formatCompactUsd : formatCompactCurrency)(u.actual)} <Tr>de</Tr> {(u.currency === "USD" ? formatCompactUsd : formatCompactCurrency)(u.target)}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
