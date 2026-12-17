import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatCompactCurrency, formatNumber, formatPercent, todayISO } from "@/lib/format";
import { periodEnd, periodLabel, periodStart } from "@/lib/goals/periods";
import { getLocale, getT } from "@/lib/i18n/server";
import { GoalMeter } from "./GoalMeter";
import { loadSalesSummaryChecked } from "@/lib/sap/sales";
import { NO_FILTERS } from "@/lib/sap/filters";
import { Tr } from "@/components/ui/Tr";

type Progress = {
  user_id: string | null; metric: string; target: number; actual: number; currency: string | null;
  target_cop: number | null; actual_cop: number | null;
};
type Day = { day: string; invoiced: number; orders: number; deliveries: number; opportunities: number; projected: number };
type Point = { day: string; n: number; billed: number | null; expected: number | null; forecast: number | null };

const DIA = 86400000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** Días hábiles (lunes a viernes) entre dos fechas, ambas incluidas. No descuenta festivos. */
function workdays(from: string, to: string) {
  let n = 0;
  for (let d = utc(from), end = utc(to); d <= end; d += DIA) {
    const w = new Date(d).getUTCDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

/** Tope del eje: el siguiente valor «redondo» (1, 2, 2.5, 5 × 10ⁿ) que deja cuatro divisiones iguales. */
function axisTop(max: number) {
  if (max <= 0) return 4;
  const raw = max / 4, pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  return step * 4;
}

/**
 * La serie del mes, día a día: lo facturado acumulado hasta hoy, el ritmo que pide la meta (repartida por igual en
 * los días hábiles) y, de hoy al cierre, el pronóstico de la página Pronóstico (pedidos y entregas por facturar,
 * oportunidades abiertas y proyección estadística, cada valor en la fecha en que se convierte en factura).
 *
 * `file`: lo facturado de cada día según el archivo de ventas de SAP, que va con corte al día anterior y es de
 * donde lee «Facturado en el mes» e Indicadores. Con él, «facturado» es esa cifra (las dos de Inicio coinciden) y
 * lo que el pronóstico ya trae de más (facturas y notas crédito posteriores al corte) cuenta solo en el cierre.
 */
function buildSeries(days: Day[], start: string, end: string, today: string, target: number, file: Map<string, number> | null = null) {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const totalWork = workdays(start, end);
  const points: Point[] = [];
  let billed = 0, rest = 0, work = 0;
  for (let ms = utc(start), n = 1; ms <= utc(end); ms += DIA, n++) {
    const day = new Date(ms).toISOString().slice(0, 10);
    const d = byDay.get(day);
    const w = new Date(ms).getUTCDay();
    if (w !== 0 && w !== 6) work++;
    const invoiced = Number(d?.invoiced ?? 0), closed = file ? file.get(day) ?? 0 : invoiced;
    billed += closed;
    rest += invoiced - closed + Number(d?.orders ?? 0) + Number(d?.deliveries ?? 0) + Number(d?.opportunities ?? 0) + Number(d?.projected ?? 0);
    points.push({
      day, n,
      billed: day <= today ? billed : null,
      expected: target > 0 && totalWork > 0 ? (target * work) / totalWork : null,
      forecast: day >= today ? billed + rest : null,
    });
  }
  return points;
}

/** La gráfica del ritmo. Va dos veces (ancha y angosta) para que los rótulos no se encojan en el celular. */
function PaceChart({ points, target, today, locale, narrow = false, label }: {
  points: Point[]; target: number; today: string; locale: "es" | "en"; narrow?: boolean; label: string;
}) {
  const W = narrow ? 380 : 800, H = narrow ? 210 : 236;
  const L = narrow ? 44 : 50, R = W - 14, T = 30, B = H - 30;
  const last = points[points.length - 1];
  const close = last.forecast ?? last.billed ?? 0;
  const top = axisTop(Math.max(target, close, ...points.map((p) => p.billed ?? 0)) * 1.04);
  const x = (n: number) => L + ((n - 1) / Math.max(1, points.length - 1)) * (R - L);
  const y = (v: number) => B - (v / top) * (B - T);
  const line = (key: "billed" | "expected" | "forecast") => points.filter((p) => p[key] !== null).map((p) => `${x(p.n).toFixed(1)},${y(p[key]!).toFixed(1)}`).join(" ");
  const now = points.find((p) => p.day === today);
  const axis = (v: number) => formatNumber(Math.round(v / 1e6));
  const dayName = (iso: string) => new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es-CO", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const ticks = [1, 8, 15, 22, points.length].filter((n, i, a) => a.indexOf(n) === i && (!now || Math.abs(n - now.n) > 1 || n === now.n));
  const flip = now ? x(now.n) > L + (R - L) * 0.6 : false;
  const step = (R - L) / Math.max(1, points.length - 1);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className={narrow ? "inicio-ritmo-svg md:hidden" : "inicio-ritmo-svg hidden md:block"}>
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i}>
          <line className="rejilla" x1={L} x2={R} y1={y((top * i) / 4)} y2={y((top * i) / 4)} />
          <text x={L - 8} y={y((top * i) / 4) + 3.5} textAnchor="end">{axis((top * i) / 4)}</text>
        </g>
      ))}
      {target > 0 && <line className="meta" x1={L} x2={R} y1={y(target)} y2={y(target)} />}
      {target > 0 && <polyline className="esperado" points={`${L},${B} ${line("expected")}`} />}
      {points.some((p) => p.forecast !== null && p.day > today) && <polyline className="proyeccion" points={`${now ? `${x(now.n).toFixed(1)},${y(now.billed ?? 0).toFixed(1)} ` : ""}${line("forecast")}`} />}
      <polyline className="facturado" points={`${L},${B} ${line("billed")}`} />
      {now && (
        <>
          <line className="hoy" x1={x(now.n)} x2={x(now.n)} y1={T - 12} y2={B} />
          <circle className="punto" cx={x(now.n)} cy={y(now.billed ?? 0)} r="4.5" />
          <text className="rotulo" x={x(now.n) + (flip ? -8 : 8)} y={T - 14} textAnchor={flip ? "end" : "start"}>
            {locale === "en" ? "Today" : "Hoy"} · {formatCompactCurrency(now.billed ?? 0)}
          </text>
        </>
      )}
      {ticks.map((n) => <text key={n} x={x(n)} y={H - 10} textAnchor="middle" className={now?.n === n ? "rotulo" : undefined}>{n}</text>)}
      {now && !ticks.includes(now.n) && <text className="rotulo" x={x(now.n)} y={H - 10} textAnchor="middle">{now.n}</text>}
      {/* Cada día responde al cursor con su lectura completa. */}
      {points.map((p) => (
        <rect key={p.day} className="dia" x={x(p.n) - step / 2} y={T - 12} width={step} height={B - T + 12}>
          <title>{[
            dayName(p.day),
            p.billed !== null ? `${locale === "en" ? "Invoiced" : "Facturado"} ${formatCompactCurrency(p.billed)}` : null,
            p.expected !== null ? `${locale === "en" ? "Expected" : "Esperado"} ${formatCompactCurrency(p.expected)}` : null,
            p.forecast !== null && p.day > today ? `${locale === "en" ? "Forecast" : "Proyección"} ${formatCompactCurrency(p.forecast)}` : null,
          ].filter(Boolean).join(" · ")}</title>
        </rect>
      ))}
    </svg>
  );
}

/**
 * Inicio: la meta del mes con su ritmo día a día. A la izquierda, el cumplimiento y cuánto falta por día hábil; a la
 * derecha, lo facturado acumulado contra el ritmo que pide la meta y la proyección de cierre (la de Pronóstico).
 * Manda la meta de ventas facturadas (SAP): la de la persona si la tiene; si no, la de la compañía para quien ve
 * todas las ventas. Quien no tiene meta ve su propia facturación y en cuánto cerraría. Si solo hay meta de ventas
 * ganadas, se muestra con el medidor de siempre, sin gráfica (no hay serie diaria de ventas ganadas).
 */
export async function GoalPace({ userId }: { userId: string }) {
  const today = todayISO();
  const start = periodStart("month", today), end = periodEnd("month", start);
  const supabase = await createClient();
  const [{ data }, locale, t] = await Promise.all([
    supabase.rpc("goal_progress", { p_period_type: "month", p_period_start: start }),
    getLocale(), getT(),
  ]);
  const rows = ((data ?? []) as Progress[]).map((r) => ({ ...r, target: Number(r.target), actual: Number(r.actual) }));
  // Una meta en dólares (mercado internacional) se lee aquí en pesos, a la TRM de presupuesto; sin esa TRM no se usa.
  const cop = (r?: (typeof rows)[number]) => !r ? null
    : r.currency === "USD" ? (r.target_cop ? { target: Number(r.target_cop), actual: Number(r.actual_cop ?? 0) } : null)
    : { target: r.target, actual: r.actual };
  const pick = (metric: string, user: string | null) => {
    const of = rows.filter((r) => r.metric === metric && r.user_id === user && r.target > 0);
    return cop(of.find((r) => r.currency !== "USD") ?? (user ? of[0] : undefined));
  };
  const mineInv = pick("invoiced_amount", userId), companyInv = pick("invoiced_amount", null);

  // La serie diaria: la de la persona si la meta es suya; si no, la de la compañía (solo quien ve todas las ventas la
  // recibe) y, si no la puede ver, la propia.
  const loadDays = async (user: string | null) => {
    const { data: bundle } = await supabase.rpc("forecast_real_bundle", { p_period_type: "month", p_period_start: start, ...(user ? { p_user: user } : {}) });
    return (bundle as unknown as { days?: Day[] } | null)?.days ?? null;
  };
  let scope: "mine" | "company" = mineInv ? "mine" : "company";
  // Lo facturado con el corte del archivo de ventas (la misma consulta de «Facturado en el mes», que queda guardada).
  const loadFile = async (user: string | null) => {
    const answer = await loadSalesSummaryChecked(start, today, user, NO_FILTERS).catch(() => ({ ok: false, data: null }));
    const byDay = answer.ok && answer.data?.loaded_at ? answer.data.by_day : null;
    if (!byDay) return null;
    return new Map(byDay.map((r) => [new Date(utc(start) + r.d * DIA).toISOString().slice(0, 10), Number(r.cur)]));
  };
  let [days, file] = await Promise.all([loadDays(scope === "mine" ? userId : null), loadFile(scope === "mine" ? userId : null)]);
  if (!days && scope === "company") { scope = "mine"; [days, file] = await Promise.all([loadDays(userId), loadFile(userId)]); }
  const invGoal = scope === "mine" ? mineInv : companyInv;
  const monthName = periodLabel("month", start, locale).split(" ")[0];
  const metas = <Link href={`/metas?tipo=month&inicio=${start}`} className="btn btn-sm btn-ghost"><Tr>Ver metas</Tr> <ArrowRight size={14} /></Link>;

  const hasSeries = Boolean(days?.some((d) => Number(d.invoiced) || Number(d.orders) || Number(d.deliveries) || Number(d.opportunities) || Number(d.projected)));
  // Sin meta de facturación: la meta de ventas ganadas, si existe, con su medidor.
  const won = invGoal ? null : pick("won_amount", userId) ?? pick("won_amount", null);
  if (!invGoal && !won && !hasSeries) return null;
  if (won) {
    const mine = Boolean(pick("won_amount", userId));
    const elapsed = workdays(start, today) / Math.max(1, workdays(start, end));
    return (
      <section className="glass p-5" data-testid="meta-ritmo">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="eyebrow"><Tr>{mine ? "Mi meta de ventas" : "Meta de ventas de la compañía"}</Tr> · <span className="first-letter:uppercase">{monthName}</span></p>
          {metas}
        </div>
        <div className="mt-2 grid gap-4 md:grid-cols-[16rem_minmax(0,1fr)] md:items-center">
          <div>
            <p className="inicio-ritmo-cifra num">{formatPercent((won.actual / won.target) * 100)}</p>
            <p className="mt-2 text-sm"><b className="num font-medium">{formatCompactCurrency(won.actual)}</b> <Tr>de</Tr> <span className="num">{formatCompactCurrency(won.target)}</span> · <Tr>Ventas ganadas</Tr></p>
          </div>
          <GoalMeter actual={won.actual} target={won.target} elapsed={elapsed} />
        </div>
      </section>
    );
  }

  const target = invGoal?.target ?? 0;
  const points = buildSeries(days ?? [], start, end, today, target, file);
  const now = points.find((p) => p.day === today)!;
  const billed = now.billed ?? 0;
  const close = points[points.length - 1].forecast ?? billed;
  const pct = target > 0 ? billed / target : 0;
  const expectedPct = target > 0 ? (now.expected ?? 0) / target : 0;
  const gapPts = Math.round((pct - expectedPct) * 100);
  const left = workdays(start, end) - workdays(start, today);
  const missing = target - billed;
  const state = !target ? null
    : pct >= 1 ? { text: t("Meta cumplida"), cls: "text-success" }
    : gapPts > 0 ? { text: `${gapPts} ${t(gapPts === 1 ? "punto por encima del ritmo" : "puntos por encima del ritmo")}`, cls: "text-success" }
    : gapPts < 0 ? { text: `${-gapPts} ${t(gapPts === -1 ? "punto por debajo del ritmo" : "puntos por debajo del ritmo")}`, cls: "text-warning" }
    : { text: t("Al ritmo esperado"), cls: "text-brand" };
  const label = t("Facturado acumulado del mes contra el ritmo que pide la meta");

  return (
    <section className="glass inicio-ritmo" data-testid="meta-ritmo" aria-label={t("Meta del mes")}>
      <div className="inicio-ritmo-izq">
        <p className="eyebrow">
          <Tr>{!target ? (scope === "mine" ? "Mi facturación de" : "Facturación de") : scope === "mine" ? "Mi meta de" : "Meta de la compañía ·"}</Tr> {monthName}
        </p>
        <p className="inicio-ritmo-cifra num" data-testid="meta-ritmo-cifra">{target ? formatPercent(pct * 100) : formatCompactCurrency(billed)}</p>
        {target > 0
          ? <p className="mt-3 text-[0.95rem]"><b className="num font-medium">{formatCompactCurrency(billed)}</b> <Tr>de</Tr> <span className="num">{formatCompactCurrency(target)}</span> <span className="text-muted"><Tr>facturados</Tr></span></p>
          : <p className="mt-3 text-sm text-muted"><Tr>Facturado en SAP en lo que va del mes.</Tr></p>}
        <div className="mt-auto pt-5">
          {state && <p className={`text-sm font-medium ${state.cls}`}>{state.text}</p>}
          {target > 0 && missing > 0 && (
            <p className="mt-0.5 text-[0.8rem] text-muted">
              <Tr>Faltan</Tr> <span className="num">{formatCompactCurrency(missing)}</span>
              {left > 0 && <> <Tr>en</Tr> <span className="num">{left}</span> <Tr>{left === 1 ? "día hábil" : "días hábiles"}</Tr> · <span className="num">{formatCompactCurrency(missing / left)}</span> <Tr>por día</Tr></>}
            </p>
          )}
          {!target && <p className="text-[0.8rem] text-muted"><Tr>Aún no hay una meta de facturación para este mes.</Tr></p>}
        </div>
      </div>
      <div className="inicio-ritmo-der">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-[0.95rem] font-medium"><Tr>{target ? "Ritmo de la meta, día a día" : "Facturación del mes, día a día"}</Tr></h2>
          {metas}
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
          <span><i className="ley" /><Tr>Facturado</Tr></span>
          {target > 0 && <span><i className="ley ley-esperado" /><Tr>Ritmo esperado</Tr></span>}
          {today < end && <span><i className="ley ley-proyeccion" /><Tr>Proyección</Tr></span>}
          {today < end && (
            <Link href={`/pronostico?tipo=month&inicio=${start}`} className="ml-auto hover:underline" data-testid="meta-ritmo-cierre">
              <Tr>Cierre proyectado</Tr> <b className={`num font-medium ${target > 0 ? (close >= target ? "text-success" : "text-warning") : "text-ink"}`}>{formatCompactCurrency(close)}</b>
            </Link>
          )}
        </p>
        <PaceChart points={points} target={target} today={today} locale={locale} label={label} />
        <PaceChart points={points} target={target} today={today} locale={locale} label={label} narrow />
        <p className="mt-1 text-[0.7rem] text-muted"><Tr>Eje en millones de pesos. El ritmo reparte la meta en los días hábiles del mes.</Tr></p>
      </div>
    </section>
  );
}
