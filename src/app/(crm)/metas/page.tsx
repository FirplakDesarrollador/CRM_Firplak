import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ObjectIcon } from "@/components/ui/icons";
import { GoalMeter } from "@/components/goals/GoalMeter";
import { ActionForm } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Tr } from "@/components/ui/Tr";
import { createClient } from "@/lib/supabase/server";
import { getUsers } from "@/lib/records/data";
import { canSystem } from "@/lib/permissions";
import { formatCompactCurrency, formatCompactUsd, formatNumber, formatPercent, todayISO } from "@/lib/format";
import { GOAL_COLUMNS, elapsedFraction, periodEnd, periodLabel, periodStart, shiftPeriod, type GoalCurrency, type GoalMetric, type GoalPeriodType } from "@/lib/goals/periods";
import { saveGoals, saveVisitGoals } from "@/lib/goals/actions";
import { summarizeVisits, visitsByUser, type VisitCell, type VisitRow } from "@/lib/goals/visits";
import { VisitFocus } from "@/components/goals/VisitFocus";
import { FOCUS_LINES } from "@/lib/objects/picklists";
import { getLocale } from "@/lib/i18n/server";
import { requireUser } from "@/lib/session";
import { AmountInput } from "@/components/ui/AmountInput";

export const metadata: Metadata = { title: "Metas" };

type Progress = {
  goal_id: string; user_id: string | null; user_name: string; metric: GoalMetric; target: number; actual: number;
  /** En USD: la meta del mercado internacional, con su lectura en pesos a la TRM de presupuesto del año. */
  currency: GoalCurrency; target_cop: number | null; actual_cop: number | null; budget_rate: number | null;
};
const col = (metric: string, currency: string) => `${metric}:${currency}`;

export default async function GoalsPage({ searchParams }: PageProps<"/metas">) {
  const [user, sp, users, locale] = await Promise.all([requireUser(), searchParams, getUsers(), getLocale()]);
  if (!canSystem(user.access, "view_dashboards")) redirect("/inicio");
  const type: GoalPeriodType = sp.tipo === "quarter" || sp.tipo === "year" ? sp.tipo : "month";
  const start = periodStart(type, typeof sp.inicio === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.inicio) ? sp.inicio : todayISO());
  const elapsed = elapsedFraction(type, start);

  const supabase = await createClient();
  const year = Number(start.slice(0, 4));
  const [{ data }, { data: budget }, { data: visitsRaw }] = await Promise.all([
    supabase.rpc("goal_progress", { p_period_type: type, p_period_start: start }),
    supabase.from("budget_rates").select("rate").eq("year", year).maybeSingle(),
    supabase.rpc("visit_focus_summary", { p_from: start, p_to: periodEnd(type, start) }),
  ]);
  // Visitas por enfoque: lo hecho y la meta de cada asesor (la del equipo es la suma).
  const visitRows = (visitsRaw ?? []) as VisitRow[];
  const visitUsers = visitsByUser(visitRows);
  const visitTeam = summarizeVisits(visitRows);
  const visitTarget = (userId: string, line: string) => visitRows.find((r) => r.user_id === userId && r.focus_line === line)?.target ?? null;
  const visitCell = (c: VisitCell) => (
    <td className="num text-right">{c.visits}{c.target !== null && <span className="text-muted"> / {c.target}</span>}</td>
  );
  const num = (v: number | null) => (v === null || v === undefined ? null : Number(v));
  const progress = ((data ?? []) as Progress[]).map((p) => ({ ...p, target: Number(p.target), actual: Number(p.actual), target_cop: num(p.target_cop), actual_cop: num(p.actual_cop), budget_rate: num(p.budget_rate) }));
  const budgetRate = budget ? Number(budget.rate) : null;
  const company = progress.filter((p) => p.user_id === null);
  const byUser = new Map<string, { name: string; goals: Map<string, Progress> }>();
  for (const p of progress.filter((x) => x.user_id)) {
    const entry = byUser.get(p.user_id!) ?? { name: p.user_name, goals: new Map() };
    entry.goals.set(col(p.metric, p.currency), p);
    byUser.set(p.user_id!, entry);
  }

  // Usuarios cuyas metas puede definir quien consulta.
  const manageable = (
    await Promise.all(users.filter((u) => u.is_active).map(async (u) => {
      const { data: ok } = await supabase.rpc("can_manage_goal", { p_user: u.id });
      return ok ? u : null;
    }))
  ).filter((u): u is NonNullable<typeof u> => Boolean(u));
  const canCompany = canSystem(user.access, "manage_users");
  const canEdit = canCompany || manageable.length > 0;
  const defineHref = `/metas?tipo=${type}&inicio=${start}&definir=1#definir-metas`;

  const fmt = (metric: GoalMetric, v: number, currency: GoalCurrency = "COP") =>
    (currency === "USD" ? formatCompactUsd(v) : GOAL_COLUMNS.find((m) => m.key === metric)?.money ? formatCompactCurrency(v) : formatNumber(v));
  const qs = (patch: Record<string, string>) => `/metas?${new URLSearchParams({ tipo: type, inicio: start, ...patch })}`;
  const targetOf = (userId: string | null, metric: GoalMetric, currency: GoalCurrency) =>
    progress.find((p) => p.user_id === userId && p.metric === metric && p.currency === currency)?.target;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ObjectIcon object="dashboard" />
          <div>
            <h1 className="text-xl font-medium"><Tr>Metas</Tr> · {periodLabel(type, start, locale)}</h1>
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
          <Link href={qs({ inicio: shiftPeriod(type, start, -1) })} className="btn btn-icon" aria-label="Anterior"><ChevronLeft size={16} /></Link>
          <Link href={qs({ inicio: periodStart(type, todayISO()) })} className="btn"><Tr>Actual</Tr></Link>
          <Link href={qs({ inicio: shiftPeriod(type, start, 1) })} className="btn btn-icon" aria-label="Siguiente"><ChevronRight size={16} /></Link>
        </div>
      </div>
      <p className="text-sm text-muted">
        <Tr>Transcurrido del periodo:</Tr> {formatPercent(elapsed * 100)} · <Tr>La línea vertical marca el ritmo esperado a la fecha.</Tr>
      </p>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {company.length === 0 && (
          <div className="glass flex flex-wrap items-center justify-between gap-3 p-5 sm:col-span-2 xl:col-span-3">
            <p className="text-sm text-muted"><Tr>No hay metas de compañía para este periodo.</Tr></p>
            {canEdit && <Link href={defineHref} className="btn btn-primary btn-sm"><Tr>Definir metas del periodo</Tr></Link>}
          </div>
        )}
        {company.map((g) => {
          const gap = g.target - g.actual;
          return (
            <section key={g.goal_id} className="glass space-y-3 p-5">
              <p className="eyebrow"><Tr>{GOAL_COLUMNS.find((m) => m.key === g.metric && m.currency === g.currency)!.label}</Tr> · <Tr>Compañía</Tr>{g.currency === "USD" && " · USD"}</p>
              <p className="kpi-value">
                {g.target ? formatPercent((g.actual / g.target) * 100) : "—"}
                <span className="kpi-unit"><Tr>cumplimiento</Tr></span>
              </p>
              <GoalMeter actual={g.actual} target={g.target} elapsed={elapsed} />
              <p className="text-xs text-muted">
                <span className="num">{fmt(g.metric, g.actual, g.currency)}</span> <Tr>de</Tr> <span className="num">{fmt(g.metric, g.target, g.currency)}</span>
                {" · "}{gap > 0 ? <><Tr>Faltan</Tr> <span className="num">{fmt(g.metric, gap, g.currency)}</span></>
                  : gap < 0 ? <><Tr>Superada por</Tr> <span className="num">{fmt(g.metric, -gap, g.currency)}</span></> : <Tr>Cumplida</Tr>}
              </p>
              {/* La meta del exterior se fija en dólares; para la compañía se lee también en pesos, a la TRM de presupuesto. */}
              {g.currency === "USD" && (g.target_cop ? (
                <p className="border-t border-line pt-3 text-xs text-muted" data-testid="meta-en-pesos">
                  <Tr>En pesos</Tr>: <span className="num font-medium text-ink">{formatPercent((Number(g.actual_cop ?? 0) / g.target_cop) * 100)}</span> · <span className="num">{formatCompactCurrency(g.actual_cop)}</span> <Tr>de</Tr> <span className="num">{formatCompactCurrency(g.target_cop)}</span>
                  {" · "}<Tr>TRM de presupuesto</Tr> <span className="num">{formatNumber(Number(g.budget_rate))}</span>
                  {g.actual > 0 && <>{" · "}<Tr>TRM promedio facturada</Tr> <span className="num">{formatNumber(Math.round(Number(g.actual_cop ?? 0) / g.actual))}</span></>}
                </p>
              ) : (
                <p className="border-t border-line pt-3 text-xs text-muted" data-testid="meta-en-pesos"><Tr>Sin TRM de presupuesto para este año: defínela abajo para leer esta meta en pesos.</Tr></p>
              ))}
            </section>
          );
        })}
      </div>

      <section className="card overflow-hidden">
        <div className="card-header"><h2 className="card-title"><Tr>Cumplimiento por asesor</Tr></h2></div>
        {byUser.size === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
            <p className="text-sm text-muted"><Tr>No hay metas individuales visibles para este periodo.</Tr></p>
            {canEdit && manageable.length > 0 && <Link href={defineHref} className="btn btn-sm"><Tr>Definir metas por asesor</Tr></Link>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th><Tr>Asesor</Tr></th>
                  {GOAL_COLUMNS.map((m) => <th key={col(m.key, m.currency)} className="min-w-44"><Tr>{m.label}</Tr>{m.currency === "USD" && " · USD"}</th>)}
                </tr>
              </thead>
              <tbody>
                {[...byUser.entries()].map(([id, u]) => (
                  <tr key={id}>
                    <td className="font-medium">{u.name}</td>
                    {GOAL_COLUMNS.map((m) => {
                      const g = u.goals.get(col(m.key, m.currency));
                      if (!g) return <td key={col(m.key, m.currency)} className="text-muted">—</td>;
                      return (
                        <td key={col(m.key, m.currency)}>
                          <div className="mb-1 flex justify-between gap-2 text-xs">
                            <span><span className="num">{fmt(m.key, g.actual, m.currency)}</span> <Tr>de</Tr> <span className="num">{fmt(m.key, g.target, m.currency)}</span></span>
                            <span className="num font-medium">{g.target ? formatPercent((g.actual / g.target) * 100) : "—"}</span>
                          </div>
                          <GoalMeter actual={g.actual} target={g.target} elapsed={elapsed} compact />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <VisitFocus summary={visitTeam} scope={periodLabel(type, start, locale)} />

      {visitUsers.length > 0 && (
        <section className="card overflow-hidden" data-testid="visitas-por-asesor">
          <div className="card-header"><h2 className="card-title"><Tr>Visitas por asesor</Tr></h2></div>
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr><th><Tr>Asesor</Tr></th><th className="text-right"><Tr>Total</Tr></th>{FOCUS_LINES.map((line) => <th key={line} className="text-right">{line}</th>)}<th className="text-right"><Tr>Sin enfoque</Tr></th></tr>
              </thead>
              <tbody>
                {visitUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="font-medium">{u.name}</td>
                    {visitCell(u.summary.total)}
                    {u.summary.lines.map((l) => <td key={l.line} className="num text-right">{l.visits}{l.target !== null && <span className="text-muted"> / {l.target}</span>}</td>)}
                    <td className="num text-right text-muted">{u.summary.none}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-4 py-2.5 text-xs text-muted"><Tr>Hechas / meta. Una visita con dos enfoques cuenta en las dos líneas y una sola vez en el total.</Tr></p>
        </section>
      )}

      {manageable.length > 0 && (
        <details id="definir-visitas" className="card scroll-mt-24" open={sp.definir === "visitas"}>
          <summary className="cursor-pointer list-none px-5 py-3 font-medium text-brand"><Tr>Definir metas de visitas</Tr></summary>
          {type !== "month" ? (
            <p className="border-t border-line p-4 text-sm text-muted"><Tr>Las metas de visitas se definen mes a mes: cambia a la vista «Mes». El trimestre y el año suman las de sus meses.</Tr></p>
          ) : (
            <ActionForm key={`visitas-${start}`} action={saveVisitGoals.bind(null, start)} className="space-y-3 border-t border-line p-4">
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr><th><Tr>Asesor</Tr></th><th><Tr>Total</Tr></th>{FOCUS_LINES.map((line) => <th key={line}>{line}</th>)}</tr>
                  </thead>
                  <tbody>
                    {manageable.map((u) => (
                      <tr key={u.id}>
                        <td className="font-medium">{u.full_name}</td>
                        {["", ...FOCUS_LINES].map((line, index) => (
                          <td key={line}>
                            <AmountInput name={`v:${u.id}:${index}`} className="input num h-8 min-w-16 text-right max-md:h-11" decimals={0}
                              aria-label={`${u.full_name} · ${line || "Total de visitas"}`} defaultValue={visitTarget(u.id, line)} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted"><Tr>Visitas del mes por asesor: el total y, si quieres, cuántas de ellas enfocadas en cada línea. Deja un campo vacío para quitar esa meta. La meta del equipo es la suma de la de sus asesores.</Tr></p>
              <div className="flex justify-end"><SubmitButton pendingText="Guardando…"><Tr>Guardar metas de visitas</Tr></SubmitButton></div>
            </ActionForm>
          )}
        </details>
      )}

      {canEdit && (
        <details id="definir-metas" className="card scroll-mt-24" open={sp.definir === "1"}>
          <summary className="cursor-pointer list-none px-5 py-3 font-medium text-brand"><Tr>Definir metas del periodo</Tr></summary>
          <ActionForm key={`${type}-${start}`} action={saveGoals.bind(null, type, start)} className="space-y-3 border-t border-line p-4">
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr><th><Tr>Asesor</Tr></th>{GOAL_COLUMNS.map((m) => <th key={col(m.key, m.currency)}><Tr>{m.label}</Tr>{m.money ? ` (${m.currency})` : ""}</th>)}</tr>
                </thead>
                <tbody>
                  {[...(canCompany ? [{ id: "company", full_name: "Compañía (total)" }] : []), ...manageable].map((u) => (
                    <tr key={u.id}>
                      <td className="font-medium">{u.id === "company" ? <Tr>Compañía (total)</Tr> : u.full_name}</td>
                      {GOAL_COLUMNS.map((m) => (
                        <td key={col(m.key, m.currency)}>
                          <AmountInput name={`g:${u.id}:${m.key}:${m.currency}`} className="input num h-8 min-w-28 text-right"
                            aria-label={`${u.full_name} · ${m.label}${m.money ? ` (${m.currency})` : ""}`} decimals={m.money ? 2 : 0}
                            defaultValue={targetOf(u.id === "company" ? null : u.id, m.key, m.currency) ?? null} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {canCompany && (
              <label className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-medium"><Tr>TRM de presupuesto</Tr> {year}</span>
                <AmountInput name="budget_rate" className="input num h-8 w-32 text-right" aria-label={`TRM de presupuesto ${year}`} decimals={2} defaultValue={budgetRate} />
                <span className="text-xs text-muted"><Tr>Pesos por dólar con los que financiera pasó a pesos el presupuesto del exterior de ese año. Con ella se lee en pesos la meta en USD.</Tr></span>
              </label>
            )}
            <p className="text-xs text-muted"><Tr>Deja un campo vacío para quitar esa meta. Los gerentes definen las metas de su equipo; nadie define la propia.</Tr> <Tr>La meta en USD es la del mercado internacional: se mide con la venta al exterior en dólares, a la TRM del día de cada factura.</Tr></p>
            <div className="flex justify-end"><SubmitButton pendingText="Guardando…"><Tr>Guardar metas</Tr></SubmitButton></div>
          </ActionForm>
        </details>
      )}
    </div>
  );
}
