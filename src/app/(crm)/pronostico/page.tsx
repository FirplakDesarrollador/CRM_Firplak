import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { IBM_Plex_Mono } from "next/font/google";
import { Camera, ChevronLeft, ChevronRight } from "lucide-react";
import { Medidor } from "@/components/sala/Mision";
import { SalaEfectos } from "@/components/sala/SalaEfectos";
import { KpiTile } from "@/components/dashboard/Charts";
import { RealForecastChart } from "@/components/forecast/RealForecastChart";
import { SelectionDetail } from "@/components/forecast/SelectionDetail";
import { loadBreakdownCustomers } from "@/lib/goals/actions";
import { ForecastBoards, ForecastFilters } from "@/components/forecast/ForecastBoards";
import { FILTER_KEYS, activeFilters, cleanKey, filterQuery, readFilters, type ScreenFilters } from "@/components/forecast/screen-filters";
import { REAL_LAYERS, layerBackground, type RealDay } from "@/components/forecast/real-layers";
import { ActionForm } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
import { AmountInput } from "@/components/ui/AmountInput";
import { TrendChart, type TrendPoint } from "@/components/forecast/TrendChart";
import { getUsers } from "@/lib/records/data";
import { createClient } from "@/lib/supabase/server";
import { can, canSystem } from "@/lib/permissions";
import { formatCompactCurrency, formatCurrency, formatDate, formatMillions, formatPercent, todayISO } from "@/lib/format";
import { periodEnd, periodLabel, periodStart, shiftPeriod, type GoalPeriodType } from "@/lib/goals/periods";
import { saveForecastAdjustment, takeForecastSnapshot } from "@/lib/goals/actions";
import { makeT } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { requireUser } from "@/lib/session";
import { INDUSTRIES } from "@/lib/objects/picklists";

import { Val } from "@/components/ui/Val";
export const metadata: Metadata = { title: "Pronóstico" };

// Misma sala de mando que Indicadores: letra de máquina para los rótulos de instrumento.
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-sala-mono", display: "swap" });

type Row = {
  user_id: string; user_name: string; closed: number; commit_amount: number; best_case: number; pipeline: number;
  open_count: number; quota: number | null; adjustment: number | null; adjustment_note: string | null; can_adjust: boolean;
};

// Colores de las categorías (tonos del design system; leyenda siempre visible).
const SEGMENTS = [
  { key: "closed", label: "Cerrado", color: "var(--success)" },
  { key: "commit_amount", label: "Compromiso", color: "var(--chart-commit)" },
  { key: "best_case", label: "Mejor caso", color: "var(--chart-best)" },
] as const;

export default async function ForecastPage({ searchParams }: PageProps<"/pronostico">) {
  const [user, sp, locale] = await Promise.all([requireUser(), searchParams, getLocale()]);
  const t = makeT(locale);
  if (!canSystem(user.access, "view_dashboards")) redirect("/inicio");
  const type: GoalPeriodType = sp.tipo === "month" || sp.tipo === "year" ? sp.tipo : "quarter";
  const start = periodStart(type, typeof sp.inicio === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.inicio) ? sp.inicio : todayISO());
  const end = periodEnd(type, start);

  // Filtros de pantalla: mercado y canal (barra de arriba) y lo tocado en los tableros. Aplican a todo el pronóstico real.
  const filters = readFilters(sp);
  const supabase = await createClient();
  // Pronóstico con lo real de SAP: la compañía para quien ve todas las ventas; si no, lo propio.
  const seesAll = user.access.isAdmin || can(user.access, "opportunities", "view_all");
  const [{ data, error }, { data: companyGoal }, { data: trendData }, users] = await Promise.all([
    supabase.rpc("forecast_summary", { p_period_type: type, p_period_start: start }),
    supabase.from("sales_goals").select("target").is("user_id", null).eq("metric", "won_amount").eq("currency", "COP").eq("period_type", type).eq("period_start", start).maybeSingle(),
    supabase.rpc("forecast_trend", { p_period_type: type, p_period_start: start }),
    getUsers(),
  ]);
  const rows = ((data ?? []) as Row[]).map((r) => ({
    ...r,
    closed: Number(r.closed), commit_amount: Number(r.commit_amount), best_case: Number(r.best_case), pipeline: Number(r.pipeline),
    quota: r.quota === null ? null : Number(r.quota), adjustment: r.adjustment === null ? null : Number(r.adjustment),
  }));
  const forecastOf = (r: (typeof rows)[number]) => r.adjustment ?? r.closed + r.commit_amount;
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
  const totals = {
    closed: sum((r) => r.closed), commit: sum((r) => r.commit_amount), best: sum((r) => r.best_case), pipeline: sum((r) => r.pipeline),
    forecast: sum(forecastOf), quota: companyGoal ? Number(companyGoal.target) : sum((r) => r.quota ?? 0),
  };
  // Historial: instantáneas del periodo y la fecha con la que se compara (por defecto,
  // la última anterior a hoy).
  const today = todayISO();
  const trend = (trendData ?? []).map((s) => ({
    date: s.taken_on, closed: Number(s.closed), commit: Number(s.commit_amount), best: Number(s.best_case),
    forecast: Number(s.forecast), quota: s.quota === null ? null : Number(s.quota),
  }));
  const pastDates = trend.map((s) => s.date).filter((d) => d < today);
  const compareDate = typeof sp.comparar === "string" && pastDates.includes(sp.comparar) ? sp.comparar : pastDates.at(-1) ?? null;
  const before = trend.find((s) => s.date === compareDate);
  const points: TrendPoint[] = trend.map((s) => ({ date: s.date, closed: s.closed, forecast: s.forecast, potential: s.closed + s.commit + s.best, quota: totals.quota || s.quota }));
  if (!trend.some((s) => s.date === today)) {
    points.push({ date: today, closed: totals.closed, forecast: totals.forecast, potential: totals.closed + totals.commit + totals.best, quota: totals.quota || null, live: true });
  }
  const { data: changes } = compareDate
    ? await supabase.rpc("pipeline_changes", { p_since: compareDate, p_period_type: type, p_period_start: start })
    : { data: [] };
  const userName = (id: string | null) => users.find((u) => u.id === id)?.full_name ?? "—";
  // Detalle pedido desde una cifra: negocios de esa persona y categoría en el periodo.
  const BUCKETS: Record<string, string> = { closed: "Cerrado", commit: "Compromiso", best_case: "Mejor caso", pipeline: "Pipeline" };
  const detailUser = typeof sp.detalle === "string" && /^[0-9a-f-]{36}$/i.test(sp.detalle) ? sp.detalle : null;
  const detailBucket = typeof sp.cat === "string" && sp.cat in BUCKETS ? sp.cat : null;
  const { data: detailRows } = detailUser
    ? await supabase.rpc("forecast_items", { p_period_type: type, p_period_start: start, p_user: detailUser })
    : { data: null };
  const items = (detailRows ?? []).filter((i) => !detailBucket || i.bucket === detailBucket);
  const canSnapshot = canSystem(user.access, "customize") || canSystem(user.access, "manage_users");
  const delta = (now: number, prev: number | undefined) => {
    if (prev === undefined || !compareDate) return null;
    const d = now - prev;
    return (
      <span className={`block ${d > 0 ? "text-success" : d < 0 ? "text-danger" : "text-muted"}`}>
        {d === 0 ? t("Sin cambio") : d > 0 ? `+${formatCompactCurrency(d)}` : `(${formatCompactCurrency(-d)})`} {t("vs.")} <Fmt date={compareDate} />
      </span>
    );
  };

  const scaleMax = Math.max(1, ...rows.map((r) => Math.max(r.closed + r.commit_amount + r.best_case, r.quota ?? 0, r.adjustment ?? 0)));

  const qs = (patch: Record<string, string>) => `/pronostico?${new URLSearchParams({ tipo: type, inicio: start, ...filterQuery(filters), ...patch })}`;
  // Cada cifra abre su detalle aquí mismo: los negocios que la forman, con la parte que cae en el periodo. (Una lista
  // de oportunidades por fecha de cierre ya no cuadraría: el pronóstico va por mes de entrega y facturación.)
  const drill = (ownerId: string, bucket: string) => `${qs({ detalle: ownerId, cat: bucket })}#detalle`;

  type ForecastRow = (typeof rows)[number];
  const figures = (r: ForecastRow) => [
    { label: "Cerrado", value: r.closed, href: drill(r.user_id, "closed") },
    { label: "Compromiso", value: r.commit_amount, href: drill(r.user_id, "commit") },
    { label: "Mejor caso", value: r.best_case, href: drill(r.user_id, "best_case") },
    { label: "Pipeline", value: r.pipeline, href: drill(r.user_id, "pipeline") },
  ];
  const composition = (r: ForecastRow) => (
    <div className="relative h-3.5" role="img"
      aria-label={`${t("Cerrado")} ${formatCompactCurrency(r.closed)}, ${t("Compromiso")} ${formatCompactCurrency(r.commit_amount)}, ${t("Mejor caso")} ${formatCompactCurrency(r.best_case)}${r.quota ? `, ${t("Meta")} ${formatCompactCurrency(r.quota)}` : ""}`}
      title={`${formatCurrency(r.closed)} · ${formatCurrency(r.commit_amount)} · ${formatCurrency(r.best_case)}`}>
      <span className="absolute inset-0 flex gap-[2px] overflow-hidden rounded-full" style={{ background: "var(--pista)" }}>
        {SEGMENTS.map((s) => {
          const v = r[s.key];
          return v > 0 ? <span key={s.key} className="h-full" style={{ width: `${(v / scaleMax) * 100}%`, background: s.color }} /> : null;
        })}
      </span>
      {r.quota ? <span className="absolute -top-1 h-5.5 w-0.5 rounded" style={{ left: `${Math.min(100, (r.quota / scaleMax) * 100)}%`, background: "var(--olive)", boxShadow: "0 0 6px var(--olive)" }} /> : null}
    </div>
  );
  // Pronóstico final con su origen; quien puede ajustar edita aquí mismo el valor.
  const finalForecast = (r: ForecastRow, fieldCls: string, noteCls: string) => {
    const final = forecastOf(r);
    return (
      <>
        <p className="num mb-1 font-medium">{formatCompactCurrency(final)}{r.quota ? <span className="ml-1.5 text-xs font-normal text-muted">{formatPercent((final / r.quota) * 100)}</span> : null}</p>
        {r.can_adjust && (
          <ActionForm action={saveForecastAdjustment.bind(null, r.user_id, type, start)} className="flex flex-wrap items-center gap-1.5">
            <AmountInput name="amount" className={`input num text-right ${fieldCls}`} aria-label={`${t("Ajuste de")} ${r.user_name}`}
              defaultValue={r.adjustment} placeholder={Math.round(r.closed + r.commit_amount)} />
            <input name="note" className={`input ${noteCls}`} placeholder={t("Nota")} aria-label={t("Nota del ajuste")} defaultValue={r.adjustment_note ?? ""} />
            <SubmitButton className="btn btn-sm" pendingText="…">Ajustar</SubmitButton>
          </ActionForm>
        )}
        <p className="mt-1 text-xs text-muted">
          {r.adjustment !== null ? <><Tr>Ajustado por el gerente</Tr>{r.adjustment_note ? ` · ${r.adjustment_note}` : ""}</> : <Tr>Cerrado + compromiso</Tr>}
        </p>
      </>
    );
  };

  return (
    <div className={`sala sala-pronostico space-y-4 ${mono.variable}`}>
      <SalaEfectos />
      {/* Título y periodo en una sola barra, que en PC se queda a la vista al recorrer los tableros. */}
      <div className="sala-cabecera sala-filtros flex flex-wrap items-center justify-between gap-3" data-solo-pc>
        <div className="flex items-center gap-3">
          <span className="sala-marca" aria-hidden />
          <div>
            <p className="sala-mono"><Tr>Sala de mando comercial</Tr></p>
            <h1 className="text-xl font-medium"><Tr>Pronóstico</Tr> · {periodLabel(type, start, locale)}</h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="segmented">
            {(["month", "quarter", "year"] as const).map((t) => (
              <Link key={t} href={qs({ tipo: t, inicio: periodStart(t, start) })} aria-current={type === t ? "page" : undefined}
                className={`btn btn-sm border-0 ${type === t ? "bg-brand text-[var(--brand-contrast)] hover:bg-brand" : "btn-ghost"}`}>
                <Tr>{t === "month" ? "Mes" : t === "quarter" ? "Trimestre" : "Año"}</Tr>
              </Link>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Link href={qs({ inicio: shiftPeriod(type, start, -1) })} className="btn btn-icon" aria-label="Anterior"><ChevronLeft size={16} /></Link>
            <Link href={qs({ inicio: periodStart(type, todayISO()) })} className="btn"><Tr>Actual</Tr></Link>
            <Link href={qs({ inicio: shiftPeriod(type, start, 1) })} className="btn btn-icon" aria-label="Siguiente"><ChevronRight size={16} /></Link>
          </div>
          <ForecastFilters filters={filters} channels={INDUSTRIES} />
        </div>
      </div>
      {error && <p className="error-text">{error.message}</p>}

      <h2 className="sala-mono pt-1"><Tr>Pronóstico real · SAP</Tr></h2>
      {/* Lo real de SAP y su composición son las consultas pesadas: el resto de la página se muestra sin esperarlas. */}
      <Suspense key={`${type}/${start}`} fallback={<div className="skeleton h-[34rem] w-full" aria-busy="true" aria-label={t("Cargando el pronóstico real")} />}>
        <RealPart type={type} start={start} end={end} userId={user.id} seesAll={seesAll} locale={locale}
          filters={filters} />
      </Suspense>

      <h2 className="sala-mono pt-2"><Tr>Oportunidades del CRM por categoría y asesor</Tr></h2>

      <div className="grid gap-3 sm:grid-cols-2 sm:max-xl:[&>*:last-child]:col-span-2 xl:grid-cols-5">
        <KpiTile label="Cerrado" {...formatMillions(totals.closed)} sub={delta(totals.closed, before?.closed)} />
        <KpiTile label="Compromiso" {...formatMillions(totals.commit)} sub={delta(totals.commit, before?.commit)} />
        <KpiTile label="Mejor caso" {...formatMillions(totals.best)}
          sub={<>{t("Pipeline:")} {formatCompactCurrency(totals.pipeline)}{delta(totals.best, before?.best)}</>} />
        <KpiTile label="Pronóstico" {...formatMillions(totals.forecast)}
          sub={<>{t("Cerrado + compromiso, o el ajuste del gerente")}{delta(totals.forecast, before?.forecast)}</>} />
        <KpiTile label="Meta" {...formatMillions(totals.quota)}
          sub={totals.quota ? `${formatPercent((totals.forecast / totals.quota) * 100)} ${t("pronosticado")}` : t("Sin meta definida")}
          tone={totals.quota ? (totals.forecast >= totals.quota ? "success" : "warning") : undefined} />
      </div>

      <section className="glass p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="card-title"><Tr>Tendencia del pronóstico</Tr></h2>
            <p className="text-xs text-muted"><Tr>Una instantánea cada lunes a las 6:00 a. m. más el valor de hoy en vivo.</Tr></p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pastDates.length > 0 && (
              <form method="get" action="/pronostico" className="flex items-center gap-1.5">
                <input type="hidden" name="tipo" value={type} />
                <input type="hidden" name="inicio" value={start} />
                <label className="text-xs text-muted" htmlFor="comparar"><Tr>Comparar con</Tr></label>
                <select id="comparar" name="comparar" className="select h-8 w-auto" defaultValue={compareDate ?? ""}>
                  {[...pastDates].reverse().map((d) => <option key={d} value={d}>{formatDate(d, locale)}</option>)}
                </select>
                <button type="submit" className="btn btn-sm"><Tr>Ver</Tr></button>
              </form>
            )}
            {canSnapshot && (
              <ActionForm action={takeForecastSnapshot} className="flex flex-col items-end gap-1">
                <SubmitButton className="btn btn-sm" pendingText="Guardando…"><Camera size={14} /> <Tr>Tomar instantánea</Tr></SubmitButton>
              </ActionForm>
            )}
          </div>
        </div>
        <TrendChart points={points} />
        {trend.length === 0 && (
          <p className="mt-2 text-xs text-muted"><Tr>Aún no hay instantáneas de este periodo: la tendencia se irá formando semana a semana.</Tr></p>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="card-header flex-wrap">
          <h2 className="card-title"><Tr>Pronóstico por asesor</Tr></h2>
          <ul className="flex flex-wrap gap-3 text-xs text-ink-2" aria-label="Leyenda">
            {SEGMENTS.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} /><Tr>{s.label}</Tr></li>
            ))}
            <li className="flex items-center gap-1.5"><span className="h-3 w-0.5 rounded" style={{ background: "var(--olive)" }} /><Tr>Meta</Tr></li>
          </ul>
        </div>
        {rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted"><Tr>No hay oportunidades que cierren en este periodo ni metas definidas.</Tr></p>
        ) : (
          <>
            {/* La tabla necesita unos 1030 px; por debajo, una tarjeta por asesor para ver las cifras sin desplazarse. */}
            <ul className="grid gap-3 p-3 md:grid-cols-2 xl:hidden">
              {rows.map((r) => (
                <li key={r.user_id} className="min-w-0 space-y-3 rounded-[10px] border border-line p-3">
                  <div>
                    <p className="font-medium">{r.user_name}</p>
                    <p className="text-xs text-muted">{r.open_count} <Tr>abiertas</Tr></p>
                  </div>
                  {composition(r)}
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                    {figures(r).map((f) => (
                      <div key={f.label}>
                        <dt className="text-xs text-muted"><Tr>{f.label}</Tr></dt>
                        <dd className="num"><Link className="link" href={f.href}>{formatCompactCurrency(f.value)}</Link></dd>
                      </div>
                    ))}
                    <div className="col-span-2">
                      <dt className="text-xs text-muted"><Tr>Meta</Tr></dt>
                      <dd className="num">{r.quota ? formatCompactCurrency(r.quota) : "—"}</dd>
                    </div>
                  </dl>
                  <div className="border-t border-line pt-3">
                    <p className="text-xs text-muted"><Tr>Pronóstico final</Tr></p>
                    {finalForecast(r, "h-10 min-w-0 flex-1 basis-32", "h-10 min-w-0 flex-1 basis-32")}
                  </div>
                </li>
              ))}
              <li className="min-w-0 rounded-[10px] bg-surface-2 p-3 md:col-span-2">
                <p className="mb-2 font-medium"><Tr>Total</Tr></p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                  {[["Cerrado", totals.closed], ["Compromiso", totals.commit], ["Mejor caso", totals.best], ["Pipeline", totals.pipeline], ["Meta", totals.quota], ["Pronóstico final", totals.forecast]].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs text-muted"><Tr>{label as string}</Tr></dt>
                      <dd className="num font-medium">{value ? formatCompactCurrency(value) : label === "Meta" ? "—" : formatCompactCurrency(0)}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            </ul>
            <div className="hidden overflow-x-auto xl:block">
              <table className="table">
                <thead>
                  <tr>
                    <th><Tr>Asesor</Tr></th>
                    <th className="min-w-56"><Tr>Composición</Tr></th>
                    <th className="text-right"><Tr>Cerrado</Tr></th>
                    <th className="text-right"><Tr>Compromiso</Tr></th>
                    <th className="text-right"><Tr>Mejor caso</Tr></th>
                    <th className="text-right"><Tr>Pipeline</Tr></th>
                    <th className="text-right"><Tr>Meta</Tr></th>
                    <th className="min-w-64"><Tr>Pronóstico final</Tr></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.user_id}>
                      <td className="font-medium">{r.user_name}<p className="text-xs text-muted">{r.open_count} <Tr>abiertas</Tr></p></td>
                      <td>{composition(r)}</td>
                      {figures(r).map((f) => (
                        <td key={f.label} className="num whitespace-nowrap text-right"><Link className="link" href={f.href}>{formatCompactCurrency(f.value)}</Link></td>
                      ))}
                      <td className="num whitespace-nowrap text-right">{r.quota ? formatCompactCurrency(r.quota) : "—"}</td>
                      <td>{finalForecast(r, "h-8 w-32", "h-8 w-36")}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-surface-2 font-medium">
                    <td className="px-3 py-2"><Tr>Total</Tr></td><td />
                    <td className="num whitespace-nowrap px-3 py-2 text-right">{formatCompactCurrency(totals.closed)}</td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right">{formatCompactCurrency(totals.commit)}</td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right">{formatCompactCurrency(totals.best)}</td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right">{formatCompactCurrency(totals.pipeline)}</td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right">{totals.quota ? formatCompactCurrency(totals.quota) : "—"}</td>
                    <td className="num whitespace-nowrap px-3 py-2">{formatCompactCurrency(totals.forecast)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </section>
      {compareDate && (
        <section className="card overflow-hidden">
          <div className="card-header flex-wrap">
            <h2 className="card-title"><Tr>Cambios en el pipeline desde</Tr> <Fmt date={compareDate} /> <span className="badge">{changes?.length ?? 0}</span></h2>
          </div>
          {(changes ?? []).length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted"><Tr>Sin cambios en las oportunidades del periodo.</Tr></p>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th><Tr>Oportunidad</Tr></th>
                    <th><Tr>Cambio</Tr></th>
                    <th className="text-right"><Tr>Valor</Tr></th>
                    <th><Tr>Fecha de cierre</Tr></th>
                    <th><Tr>Etapa</Tr></th>
                  </tr>
                </thead>
                <tbody>
                  {(changes ?? []).slice(0, 50).map((c) => {
                    const amountDiff = Number(c.amount_after ?? 0) - Number(c.amount_before ?? 0);
                    const tags: { label: string; cls: string }[] = [];
                    if (c.is_new) tags.push({ label: "Nueva", cls: "badge-info" });
                    if (c.is_closed && !c.was_closed) tags.push(c.is_won ? { label: "Ganada", cls: "badge-success" } : { label: "Perdida", cls: "badge-danger" });
                    if (!c.is_new && amountDiff !== 0) tags.push({ label: amountDiff > 0 ? "Valor ↑" : "Valor ↓", cls: amountDiff > 0 ? "badge-success" : "badge-warning" });
                    if (!c.is_new && c.close_before !== c.close_after) {
                      tags.push(c.close_after > end || c.close_after < start ? { label: "Salió del periodo", cls: "badge-danger" } : { label: "Fecha movida", cls: "badge-warning" });
                    }
                    if (!c.is_new && c.stage_before !== c.stage_after && !(c.is_closed && !c.was_closed)) tags.push({ label: "Etapa", cls: "" });
                    return (
                      <tr key={c.opportunity_id}>
                        <td>
                          <Link href={`/oportunidades/${c.opportunity_id}`} className="link font-medium">{c.name}</Link>
                          <p className="text-xs text-muted">{userName(c.owner_id)}</p>
                        </td>
                        <td><span className="flex flex-wrap gap-1">{tags.map((g) => <span key={g.label} className={`badge ${g.cls}`}><Tr>{g.label}</Tr></span>)}</span></td>
                        <td className="num whitespace-nowrap text-right">
                          {c.is_new ? formatCompactCurrency(c.amount_after) : <>{formatCompactCurrency(c.amount_before)} → {formatCompactCurrency(c.amount_after)}</>}
                          {!c.is_new && amountDiff !== 0 && (
                            <span className={`block text-xs ${amountDiff > 0 ? "text-success" : "text-danger"}`}>
                              {amountDiff > 0 ? `+${formatCompactCurrency(amountDiff)}` : `(${formatCompactCurrency(-amountDiff)})`}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap text-sm">
                          {c.is_new || c.close_before === c.close_after ? <Fmt date={c.close_after} /> : <><Fmt date={c.close_before} /> → <Fmt date={c.close_after} /></>}
                        </td>
                        <td className="text-sm">{c.is_new || c.stage_before === c.stage_after ? <Val>{c.stage_after}</Val> : <><Val>{c.stage_before}</Val> → <Val>{c.stage_after}</Val></>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {detailUser && (
        <section id="detalle" className="card scroll-mt-32 overflow-hidden" aria-label={t("Detalle del pronóstico")}>
          <div className="card-header flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="card-title">{detailBucket ? t(BUCKETS[detailBucket]) : t("Negocios")} · {userName(detailUser)} <span className="badge">{items.length}</span></h2>
              <p className="text-xs text-muted"><Tr>Negocios que se entregan y facturan en este periodo, con la parte de su valor que cae aquí.</Tr></p>
            </div>
            <Link href={qs({})} className="btn btn-sm"><Tr>Cerrar detalle</Tr></Link>
          </div>
          {items.length === 0 ? <p className="px-4 py-6 text-center text-sm text-muted"><Tr>No hay negocios en esta categoría para el periodo.</Tr></p> : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th><Tr>Oportunidad</Tr></th>
                    <th className="text-right"><Tr>En este periodo</Tr></th>
                    <th className="text-right"><Tr>Valor total</Tr></th>
                    <th><Tr>Entrega y facturación</Tr></th>
                    <th><Tr>Cierre</Tr></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => {
                    const partial = Number(i.amount) < Number(i.total) - 0.5;
                    return (
                      <tr key={`${i.opportunity_id}-${i.bucket}`}>
                        <td>
                          <Link href={`/oportunidades/${i.opportunity_id}`} className="link font-medium">{i.opportunity_name}</Link>
                          <p className="text-xs text-muted">{i.account_name ?? "—"}</p>
                        </td>
                        <td className="num whitespace-nowrap text-right font-medium">
                          {formatCurrency(Number(i.amount))}
                          {partial && <span className="block text-xs font-normal text-muted">{formatPercent((Number(i.amount) / Number(i.total)) * 100)} <Tr>del negocio</Tr></span>}
                        </td>
                        <td className="num whitespace-nowrap text-right">{formatCurrency(Number(i.total))}</td>
                        <td className="whitespace-nowrap text-sm">
                          {i.first_date === i.last_date ? <Fmt date={i.first_date} /> : <><Fmt date={i.first_date} /> – <Fmt date={i.last_date} /></>}
                          {partial && <span className="badge badge-info ml-2"><Tr>Por partes</Tr></span>}
                        </td>
                        <td className="whitespace-nowrap text-sm"><Fmt date={i.close_date} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <p className="text-xs text-muted">
        <Tr>Cada negocio cae en el mes en que se entrega y factura, según la «Entrega estimada» de sus cotizaciones (y de cada línea, si es por partes); si el cliente tiene cierre de facturación y la entrega cae ese día o después, pasa al mes siguiente. Sin cotización con fecha, va por la «Entrega estimada» de la oportunidad; sin ninguna de las dos, no suma al pronóstico.</Tr>
      </p>
      <p className="text-xs text-muted">
        <Tr>La categoría de pronóstico viene de la etapa de cada oportunidad (Configuración → Pipelines y etapas) y se puede cambiar en la oportunidad.</Tr>
      </p>
    </div>
  );
}

type Bundle = {
  days: { day: string; invoiced: number; orders: number; deliveries: number; opportunities: number; projected: number }[];
  breakdown: { dimension: string; key: string; invoiced: number; backlog: number; opportunities: number; projected: number }[];
  units: { key: string; name: string; pooled: boolean; channel: string; months: number; base: number; placed: number; projected: number }[];
};

/**
 * El pronóstico con lo real de SAP y su composición. Va aparte porque sus consultas son las pesadas de la página:
 * así el encabezado y las tablas del CRM se muestran de una vez y esto llega cuando está listo.
 */
async function RealPart({ type, start, end, userId, seesAll, locale, filters }: {
  type: GoalPeriodType; start: string; end: string; userId: string; seesAll: boolean; locale: Awaited<ReturnType<typeof getLocale>>;
  filters: ScreenFilters;
}) {
  const t = makeT(locale);
  const user = { id: userId };
  const supabase = await createClient();
  const filtered = activeFilters(filters);
  // Lo elegido en un tablero (o el canal de la barra) se abre en sus clientes, debajo de los tableros.
  const pickedDim = (["zone", "seller", "group", "country", "channel"] as const).find((k) => filters[k]) ?? null;
  const [{ data: bundleRaw, error: bundleError }, { data: realGoal }, { data: staleRows }, { data: undatedRows }, { data: earlyRows }, { data: shiftRows }, pickedCustomers] = await Promise.all([
    // La serie por día, la composición por corte y el detalle de la proyección, en una sola consulta: la proyección
    // se calcula una vez. Los filtros de pantalla aplican a las tres.
    supabase.rpc("forecast_real_bundle", { p_period_type: type, p_period_start: start, ...(seesAll ? {} : { p_user: user.id }),
      ...(filtered ? { p_filters: filtered } : {}) }),
    // La meta de facturación del periodo (de la compañía o de la persona), si está definida.
    (seesAll
      ? supabase.from("sales_goals").select("target").is("user_id", null)
      : supabase.from("sales_goals").select("target").eq("user_id", user.id))
      .eq("metric", "invoiced_amount").eq("currency", "COP").eq("period_type", type).eq("period_start", start).maybeSingle(),
    // Pedidos y entregas vencidos hace más de 30 días: no suman al pronóstico, se listan para revisarlos en SAP.
    supabase.rpc("forecast_stale_backlog", seesAll ? {} : { p_user: user.id }),
    // Oportunidades abiertas sin fecha de entrega: no suman al pronóstico, se listan para completarlas.
    supabase.rpc("forecast_undated_opportunities", seesAll ? {} : { p_user: user.id }),
    // Oportunidades del periodo en etapas de 30 % o menos: todavía no suman al pronóstico de ventas.
    supabase.rpc("forecast_early_opportunities", { p_period_type: type, p_period_start: start, ...(seesAll ? {} : { p_user: user.id }) }),
    // Pedidos con ajuste de fecha: lo que cuenta en este periodo por decisión comercial y no por la fecha de SAP.
    supabase.rpc("forecast_shift_candidates", seesAll ? {} : { p_user: user.id }),
    pickedDim ? loadBreakdownCustomers(type, start, pickedDim, filters[pickedDim]!, seesAll ? null : user.id, filtered).catch(() => []) : null,
  ]);
  // Una consulta fallida no es un pronóstico en cero: se dice que no se pudo y se ofrece volver a intentar.
  if (bundleError || !bundleRaw) {
    return (
      <section className="glass p-5" role="alert" data-testid="pronostico-error">
        <h2 className="card-title"><Tr>No se pudo calcular el pronóstico</Tr></h2>
        <p className="mt-2 text-sm text-ink-2"><Tr>La consulta falló y no hay cifras que mostrar; no significa que el pronóstico sea cero.</Tr></p>
        <Link href={`/pronostico?${new URLSearchParams({ tipo: type, inicio: start, ...filterQuery(filters) })}`} className="btn mt-3 inline-flex"><Tr>Volver a intentar</Tr></Link>
      </section>
    );
  }
  const bundle = bundleRaw as unknown as Bundle | null;
  const realRows = bundle?.days ?? [], breakdownRows = bundle?.breakdown ?? [], statRows = bundle?.units ?? [];
  const stat = statRows.map((r) => ({ ...r, base: Number(r.base), placed: Number(r.placed), projected: Number(r.projected) }));
  const shifted = (shiftRows ?? []).filter((r) => r.target_month && r.target_month >= start && r.target_month <= end
    && !(r.source_month >= start && r.source_month <= end));
  const shiftedTotal = shifted.reduce((n, r) => n + Number(r.amount), 0);
  const layers = (r: NonNullable<typeof breakdownRows>[number]) => ({ invoiced: Number(r.invoiced), backlog: Number(r.backlog), opportunities: Number(r.opportunities), projected: Number(r.projected) });
  const stale = (staleRows ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
  const staleTotal = stale.reduce((n, r) => n + r.amount, 0);
  const undated = (undatedRows ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
  const undatedTotal = undated.reduce((n, r) => n + r.amount, 0);
  const early = (earlyRows ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
  const earlyTotal = early.reduce((n, r) => n + r.amount, 0);
  // Acumulado día a día: lo facturado hasta cada día y lo que se espera facturar hasta él.
  const realToday = todayISO();
  const byDay = new Map((realRows ?? []).map((r) => [r.day, r]));
  const realDays: RealDay[] = [];
  const acc = { invoiced: 0, backlog: 0, opportunities: 0, projected: 0 };
  for (let d = start; d <= end; d = nextDay(d)) {
    const r = byDay.get(d);
    if (r) {
      acc.invoiced += Number(r.invoiced);
      acc.backlog += Number(r.orders) + Number(r.deliveries);
      acc.opportunities += Number(r.opportunities);
      acc.projected += Number(r.projected);
    }
    realDays.push({ date: d, ...acc });
  }
  const real = {
    invoiced: acc.invoiced, backlog: acc.backlog, opportunities: acc.opportunities, projected: acc.projected,
    orders: (realRows ?? []).reduce((n, r) => n + Number(r.orders), 0), deliveries: (realRows ?? []).reduce((n, r) => n + Number(r.deliveries), 0),
    total: acc.invoiced + acc.backlog + acc.opportunities + acc.projected,
  };
  // La meta es de todo el periodo: con filtros no hay contra qué comparar la parte que se ve.
  const realQuota = realGoal && !filtered ? Number(realGoal.target) : null;
  const realScale = Math.max(1, real.total, realQuota ?? 0);

  return (
    <>
      <section className="space-y-4" aria-label={t("Pronóstico con lo real de SAP")}>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {/* El protagonista: con cuánto cierra el periodo frente a su meta, en el mismo medidor de Indicadores. */}
          <div className="glass flex flex-col p-5 text-center">
            <p className="eyebrow text-left"><Tr>Pronóstico con lo real de SAP</Tr>{!seesAll && <span className="badge ml-2 normal-case tracking-normal"><Tr>Lo tuyo</Tr></span>}</p>
            <div className="my-auto py-2">
            {realQuota
              ? <div className="mt-2"><Medidor pct={real.total / realQuota} elapsed={0} tone={real.total >= realQuota ? "var(--olive)" : "var(--amber)"} label={t("Pronóstico frente a la meta")} /></div>
              : <p className="sala-mono"><Tr>Pronóstico del periodo</Tr></p>}
            <p className={`kpi-value ${realQuota ? "-mt-2" : "mt-2"}`} data-testid="pronostico-real">{formatMillions(real.total).value}<span className="kpi-unit"><Tr>Millones COP</Tr></span></p>
            <p className="mt-1 text-xs font-medium" style={realQuota ? { color: real.total >= realQuota ? "var(--olive)" : "var(--amber)" } : undefined}>
              {realQuota
                ? <>{formatPercent((real.total / realQuota) * 100)} {t("de la meta de")} {formatCompactCurrency(realQuota)}{real.total < realQuota && <> · {t("faltan")} {formatCompactCurrency(realQuota - real.total)}</>}</>
                : <span className="text-muted">{t(filtered ? "Con filtros: la meta es del total y no se compara" : "Sin meta definida")}</span>}
            </p>
            <p className="mx-auto mt-3 max-w-[52ch] text-xs text-muted"><Tr>Lo ya facturado, más los pedidos y entregas que faltan por facturar, más las oportunidades abiertas, cada valor en la fecha en que se convierte en factura; y la proyección estadística de Canal Distribución y B2C.</Tr></p>
            </div>
          </div>

          <div className="glass sala-composicion min-w-0 p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="card-title"><Tr>De qué está hecho el pronóstico</Tr></h2>
              <p className="text-xs text-muted"><Tr>De lo más seguro a lo menos</Tr></p>
            </div>
            {/* Una sola barra, de lo más seguro a lo menos, con la meta como marca. */}
            <div className="relative mt-4 h-5 rounded-full" role="img"
              aria-label={REAL_LAYERS.map((l) => `${t(l.label)} ${formatCompactCurrency(real[l.key])}`).join(", ")}>
              <span className="sala-capas absolute inset-0 flex gap-[2px] overflow-hidden rounded-full" style={{ background: "var(--pista)" }}>
                {REAL_LAYERS.map((l) => (real[l.key] > 0
                  ? <span key={l.key} className="h-full" style={{ width: `${(real[l.key] / realScale) * 100}%`, background: layerBackground(l) }} />
                  : null))}
              </span>
              {realQuota ? <span className="absolute -top-1 h-7 w-0.5 rounded" style={{ left: `${Math.min(100, (realQuota / realScale) * 100)}%`, background: "var(--olive)", boxShadow: "0 0 6px var(--olive)" }} title={t("Meta")} /> : null}
            </div>
            <dl className="mt-4 grid gap-3 sm:grid-cols-2">
              {REAL_LAYERS.map((l) => (
                <div key={l.key} className="sala-ficha">
                  <dt className="sala-mono flex items-center gap-1.5"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: layerBackground(l) }} /><Tr>{l.label}</Tr></dt>
                  <dd className="cifra num" data-testid={`real-${l.key}`}>{formatCompactCurrency(real[l.key])}</dd>
                  <dd className="text-xs text-muted">
                    {l.key === "invoiced" ? <Tr>Ventas netas de SAP, en su fecha de factura.</Tr>
                      : l.key === "backlog" ? <>{t("Pedidos")} {formatCompactCurrency(real.orders)} · {t("Entregas sin facturar")} {formatCompactCurrency(real.deliveries)}. <Tr>Fecha de despacho o de entrega más 4 días; en Exterior y en pedidos «Sin POD», la misma fecha.</Tr></>
                        : l.key === "opportunities" ? <Tr>Abiertas en el CRM con más de 30 % de probabilidad, en su mes de entrega y facturación.</Tr>
                          : <Tr>Canal Distribución y B2C: lo que cada cliente viene comprando, menos lo que ya tiene puesto en el mes.</Tr>}
                  </dd>
                </div>
              ))}
            </dl>
        {/* Ajustes de fecha: cuánto de este periodo es decisión comercial, y la entrada para revisarlos. */}
        <p className="mt-4 flex flex-wrap items-baseline gap-x-2 border-t border-line pt-3 text-sm" data-testid="real-ajustes">
          <span className="font-medium"><Tr>Ajustes de fecha</Tr></span>
          {shifted.length > 0
            ? <><span className="num">{formatCompactCurrency(shiftedTotal)}</span><span className="text-xs text-muted">· {shifted.length} {t(shifted.length === 1 ? "pedido" : "pedidos")} · <Tr>traídos a este periodo por decisión comercial</Tr></span></>
            : <span className="text-xs text-muted"><Tr>Ningún pedido movido a este periodo.</Tr></span>}
          <Link href="/pronostico/ajustes" className="link text-xs"><Tr>Revisar pedidos de los meses siguientes</Tr></Link>
          <Link href="/pronostico/clientes-por-pedir" className="link text-xs"><Tr>Clientes por pedir</Tr></Link>
        </p>
        {stat.length > 0 && (
          <details className="group/proyeccion mt-3 border-t border-line pt-3" data-testid="real-proyeccion">
            <summary className="inline-flex cursor-pointer list-none flex-wrap items-center gap-x-1.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
              <ChevronRight size={14} aria-hidden="true" className="transition-transform group-open/proyeccion:rotate-90" />
              <Tr>Proyección estadística</Tr>
              <span className="num">{formatCompactCurrency(real.projected)}</span>
              <span className="text-xs font-normal text-muted">· {stat.filter((r) => !r.pooled).length} {t(stat.filter((r) => !r.pooled).length === 1 ? "cliente uno por uno" : "clientes uno por uno")} · <Tr>el resto, en bolsa por canal</Tr></span>
            </summary>
            <p className="mt-2 max-w-[86ch] text-xs text-muted"><Tr>Para Canal Distribución y Canal B2C del mercado nacional, que casi no tienen oportunidades en el CRM. A cada cliente se le proyecta el promedio mensual de sus últimos 6 meses completos, menos lo que ya tiene facturado, en pedidos y entregas abiertos o en oportunidades de ese mes. En el mes en curso, lo que falta se reduce según los días hábiles que quedan. Se proyectan uno por uno los clientes de Distribución que compraron en 4 o más de los 6 meses; los ocasionales, los nuevos y todo B2C van como una bolsa por canal. Es una estimación: en las pruebas con 2026, el total nacional de Distribución se desvió 13 % en promedio.</Tr> <Tr>Canal Distribución del exterior va por frecuencia de compra, con 12 meses de historia: el que compra casi todos los meses se proyecta cada mes, y el que compra cada cierto tiempo, en el mes en que le toca.</Tr> <Link href="/pronostico/clientes-por-pedir" className="link"><Tr>Ver clientes por pedir</Tr></Link></p>
            <div className="max-h-96 overflow-auto">
              <table className="table mt-2">
                <thead>
                  <tr>
                    <th><Tr>Cliente</Tr></th>
                    <th className="text-right"><Tr>{type === "month" ? "Promedio mensual" : "Promedio por los meses proyectados"}</Tr></th>
                    <th className="text-right"><Tr>Ya puesto</Tr></th>
                    <th className="text-right"><Tr>Proyección</Tr></th>
                  </tr>
                </thead>
                <tbody>
                  {stat.map((r) => (
                    <tr key={r.key} data-testid="proyeccion-cliente">
                      <td>{r.name}{r.pooled && <span className="badge ml-2"><Tr>Bolsa</Tr></span>}</td>
                      <td className="num text-right">{formatCurrency(r.base)}</td>
                      <td className="num text-right">{formatCurrency(r.placed)}</td>
                      <td className="num text-right font-medium">{formatCurrency(r.projected)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
        {early.length > 0 && (
          <details className="group/temprana mt-3 border-t border-line pt-3" data-testid="real-etapa-temprana">
            <summary className="inline-flex cursor-pointer list-none flex-wrap items-center gap-x-1.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
              <ChevronRight size={14} aria-hidden="true" className="transition-transform group-open/temprana:rotate-90" />
              <Tr>En etapa temprana</Tr>
              <span className="num">{formatCompactCurrency(earlyTotal)}</span>
              <span className="text-xs font-normal text-muted">· {early.length} {t(early.length === 1 ? "oportunidad" : "oportunidades")} · <Tr>no suma al pronóstico</Tr></span>
            </summary>
            <p className="mt-2 max-w-[80ch] text-xs text-muted"><Tr>Oportunidades que se entregarían en este periodo pero siguen en una etapa de 30 % de probabilidad o menos. Entran al pronóstico cuando avanzan de etapa.</Tr>{filtered ? <> <Tr>Esta lista no sigue los filtros de la pantalla.</Tr></> : null}</p>
            <div className="max-h-80 overflow-auto">
              <table className="table mt-2">
                <thead>
                  <tr>
                    <th><Tr>Oportunidad</Tr></th>
                    <th><Tr>Cuenta</Tr></th>
                    <th><Tr>Asesor</Tr></th>
                    <th><Tr>Etapa</Tr></th>
                    <th><Tr>Entrega</Tr></th>
                    <th className="text-right"><Tr>Valor</Tr></th>
                  </tr>
                </thead>
                <tbody>
                  {early.map((r) => (
                    <tr key={r.opportunity_id}>
                      <td><Link href={`/oportunidades/${r.opportunity_id}`} className="link">{r.name}</Link></td>
                      <td>{r.account_name ?? "—"}</td>
                      <td>{r.owner_name ?? "—"}</td>
                      <td className="whitespace-nowrap">{r.stage_name ?? "—"} <span className="num text-muted">{r.probability} %</span></td>
                      <td className="num whitespace-nowrap">{formatDate(r.forecast_date, locale)}</td>
                      <td className="num text-right">{formatCurrency(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
        {undated.length > 0 && (
          <details className="group/sinfecha mt-3 border-t border-line pt-3" data-testid="real-sin-entrega">
            <summary className="inline-flex cursor-pointer list-none flex-wrap items-center gap-x-1.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
              <ChevronRight size={14} aria-hidden="true" className="transition-transform group-open/sinfecha:rotate-90" />
              <Tr>Sin fecha de entrega</Tr>
              <span className="num">{formatCompactCurrency(undatedTotal)}</span>
              <span className="text-xs font-normal text-muted">· {undated.length} {t(undated.length === 1 ? "oportunidad" : "oportunidades")} · <Tr>no suma al pronóstico</Tr></span>
            </summary>
            <p className="mt-2 max-w-[80ch] text-xs text-muted"><Tr>Oportunidades abiertas sin cotización con fecha de entrega y sin «Entrega estimada». La fecha de cierre dice cuándo se cierra el negocio, no cuándo se factura: para que sumen, ponles la «Entrega estimada».</Tr>{filtered ? <> <Tr>Esta lista no sigue los filtros de la pantalla.</Tr></> : null}</p>
            <div className="max-h-80 overflow-auto">
              <table className="table mt-2">
                <thead>
                  <tr>
                    <th><Tr>Oportunidad</Tr></th>
                    <th><Tr>Cuenta</Tr></th>
                    <th><Tr>Asesor</Tr></th>
                    <th><Tr>Etapa</Tr></th>
                    <th><Tr>Fecha de cierre</Tr></th>
                    <th className="text-right"><Tr>Valor</Tr></th>
                  </tr>
                </thead>
                <tbody>
                  {undated.map((r) => (
                    <tr key={r.opportunity_id}>
                      <td><Link href={`/oportunidades/${r.opportunity_id}`} className="link">{r.name}</Link></td>
                      <td>{r.account_name ?? "—"}</td>
                      <td>{r.owner_name ?? "—"}</td>
                      <td>{r.stage_name ?? "—"}</td>
                      <td className="num whitespace-nowrap">{formatDate(r.close_date, locale)}</td>
                      <td className="num text-right">{formatCurrency(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
        {stale.length > 0 && (
          <details className="group/atrasado mt-3 border-t border-line pt-3" data-testid="real-atrasado">
            <summary className="inline-flex cursor-pointer list-none flex-wrap items-center gap-x-1.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
              <ChevronRight size={14} aria-hidden="true" className="transition-transform group-open/atrasado:rotate-90" />
              <Tr>Atrasado por revisar</Tr>
              <span className="num">{formatCompactCurrency(staleTotal)}</span>
              <span className="text-xs font-normal text-muted">· {stale.length} {t(stale.length === 1 ? "documento" : "documentos")} · <Tr>no suma al pronóstico</Tr></span>
            </summary>
            <p className="mt-2 max-w-[80ch] text-xs text-muted"><Tr>Pedidos y entregas abiertos en SAP que debían facturarse hace más de 30 días. No se cuentan en el pronóstico: conviene facturarlos o cerrarlos en SAP.</Tr></p>
            <div className="max-h-80 overflow-auto">
              <table className="table mt-2">
                <thead>
                  <tr>
                    <th><Tr>Documento</Tr></th>
                    <th><Tr>Cliente</Tr></th>
                    <th><Tr>Vendedor</Tr></th>
                    <th><Tr>Fecha</Tr></th>
                    <th className="text-right"><Tr>Días de atraso</Tr></th>
                    <th className="text-right"><Tr>Valor sin IVA</Tr></th>
                  </tr>
                </thead>
                <tbody>
                  {stale.map((r) => (
                    <tr key={`${r.kind}-${r.doc_num}`}>
                      <td className="whitespace-nowrap">{t(r.kind === "order" ? "Pedido" : "Entrega")} <span className="num">{r.doc_num}</span></td>
                      <td>{r.customer_name ?? "—"}</td>
                      <td>{r.seller ?? "—"}</td>
                      <td className="num whitespace-nowrap">{formatDate(r.due_date, locale)}</td>
                      <td className="num text-right">{r.overdue_days}</td>
                      <td className="num text-right">{formatCurrency(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
          </div>
        </div>

        <div className="glass p-5">
          <h2 className="card-title"><Tr>Cómo se llega al cierre</Tr></h2>
          <div className="mt-3">
            <RealForecastChart days={realDays} today={realToday} quota={realQuota} mode={type === "month" ? "weeks" : "months"} />
          </div>
        <p className="mt-2 text-xs text-muted">
          <Tr>En un mes, cada barra es lo acumulado al cierre de la semana; en trimestre y año, lo que se factura en cada mes. La línea es el total: continua hasta hoy y punteada en lo proyectado. Lo facturado después del último archivo de ventas se toma de las facturas de SAP. Lo que ya debía haberse facturado se cuenta hoy, salvo lo vencido hace más de 30 días, que va en «Atrasado por revisar». Los pedidos y entregas abiertos son todos los de SAP, sean o no cuentas del CRM. La proyección estadística va en naranja y se reparte en los días hábiles que le quedan a cada mes.</Tr>
          </p>
        </div>
      </section>

      <ForecastBoards data={breakdownRows.map((r) => ({ dimension: r.dimension, key: r.key, ...layers(r) }))} filters={filters} />

      {pickedCustomers && (
        <SelectionDetail customers={pickedCustomers}
          title={FILTER_KEYS.filter((k) => k !== "market" && filters[k]).map((k) => cleanKey(filters[k]!)).join(" · ")}
          note={[filters.group ? t("Subgrupo del cliente en SAP. Los constructores del mercado nacional van por el segmento del pedido o de la venta.") : null,
            filters.country ? t("Solo el mercado internacional: el país es el territorio del cliente en SAP.") : null].filter(Boolean).join(" ")} />
      )}
    </>
  );
}

function nextDay(iso: string) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
}
