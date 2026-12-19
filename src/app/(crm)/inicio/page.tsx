import { IntentLink } from "@/components/ui/IntentLink";
import { LinkPending } from "@/components/ui/LinkPending";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ChevronRight } from "lucide-react";
import { KpiTile } from "@/components/dashboard/Charts";
import { ObjectIcon } from "@/components/ui/icons";
import { ActivityItem } from "@/components/activities/ActivityItem";
import { getMyOpenActivities, getUpcomingMeetings } from "@/components/activities/data";
import { StageBadge } from "@/components/records/FieldValue";
import { after } from "next/server";
import { createClient, mcpSession } from "@/lib/supabase/server";
import { ms365Configured } from "@/lib/ms365/config";
import { getConnection } from "@/lib/ms365/graph";
import { syncIsDue, syncUser } from "@/lib/ms365/sync";
import { addDaysISO, formatCompactCurrency, formatCurrency, formatMillions, formatPercent, plural, todayISO } from "@/lib/format";
import { resolvePeriod } from "@/lib/periods";
import { requireUser } from "@/lib/session";
import { getLocale, getT } from "@/lib/i18n/server";
import { Suspense } from "react";
import { GoalPace } from "@/components/goals/GoalPace";
import { periodStart } from "@/lib/goals/periods";
import { loadSalesSummaryChecked } from "@/lib/sap/sales";
import { NO_FILTERS } from "@/lib/sap/filters";
import { can } from "@/lib/permissions";

import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
import { InstallBanner } from "@/components/pwa/InstallApp";
import { PrepareDayCard } from "@/components/offline/PrepareDayCard";
export const metadata: Metadata = { title: "Inicio" };

type Kpis = Record<string, number>;

/**
 * Primera cifra de la fila: lo facturado en SAP en lo que va del mes (de la persona, o de la compañía para quien ve
 * todas las ventas) frente a su comparación. Sin ventas de SAP cargadas, las ventas ganadas del CRM, como antes.
 */
async function SalesTile({ userId, seesAll, k }: { userId: string; seesAll: boolean; k: Kpis }) {
  const t = await getT();
  const today = todayISO();
  const answer = await loadSalesSummaryChecked(periodStart("month", today), today, seesAll ? null : userId, NO_FILTERS).catch(() => ({ ok: false, data: null }));
  // Si la consulta falló no se cambia la cifra por las ventas ganadas del CRM, que son otra cosa: se dice que no se pudo.
  if (!answer.ok) {
    return <KpiTile label={seesAll ? "Facturado en el mes" : "Mi facturación del mes"} value="—" sub={t("No se pudo consultar la facturación. Recarga la página.")} tone="danger" />;
  }
  const sales = answer.data;
  if (!sales?.loaded_at) {
    return <KpiTile label="Mis ventas del mes" {...formatMillions(k.won_amount ?? 0)} sub={`${k.won_count ?? 0} ${t(plural(k.won_count, "oportunidad ganada", "oportunidades ganadas"))}`} tone="success" />;
  }
  const prev = sales.compare.available ? Number(sales.total_prev ?? 0) : 0;
  const delta = prev > 0 ? ((Number(sales.total) - prev) / prev) * 100 : null;
  const against = t(sales.compare.mode === "year" ? "frente al año anterior" : "frente al promedio del año a este día");
  return (
    <KpiTile label={seesAll ? "Facturado en el mes" : "Mi facturación del mes"} {...formatMillions(sales.total)}
      sub={delta === null ? t("Sin periodo para comparar") : `${delta >= 0 ? "+" : "−"}${formatPercent(Math.abs(delta))} ${against}`}
      tone={delta === null ? undefined : delta >= 0 ? "success" : "danger"} />
  );
}

function greeting(locale: "es" | "en") {
  const hour = Number(new Intl.DateTimeFormat("es-CO", { hour: "numeric", hour12: false, timeZone: "America/Bogota" }).format(new Date()));
  if (locale === "en") return hour < 12 ? "Good morning" : hour < 19 ? "Good afternoon" : "Good evening";
  return hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";
}

export default async function HomePage() {
  const t = await getT();
  const locale = await getLocale();
  const user = await requireUser();
  const today = todayISO();
  const month = resolvePeriod("this_month");
  const supabase = await createClient();

  // Microsoft 365: si toca, se sincroniza después de enviar la página (no la hace esperar).
  if (ms365Configured() && syncIsDue(await getConnection(user.id))) {
    const { data: session } = await supabase.auth.getSession();
    const accessToken = session.session?.access_token;
    if (accessToken) {
      after(() => mcpSession.run({ accessToken }, () => syncUser(user.id))
        .catch((e) => console.error("Microsoft 365: sincronización en segundo plano", (e as Error).message)));
    }
  }

  const [{ data: dash }, tasks, meetings, { data: opps }, { data: recent }, { count: approvals }] = await Promise.all([
    supabase.rpc("crm_dashboard", { p_from: month.from, p_to: month.to, p_owner: user.id }),
    getMyOpenActivities(user.id, { until: addDaysISO(today, 1), limit: 12 }),
    getUpcomingMeetings(user.id, new Date().toISOString(), `${addDaysISO(today, 7)}T23:59:59-05:00`),
    supabase
      .from("opportunities")
      .select("id, name, amount, close_date, account:accounts!opportunities_account_id_fkey(name), stage:pipeline_stages!opportunities_stage_id_fkey(name, color, category, probability)")
      .eq("owner_id", user.id)
      .eq("is_closed", false)
      .order("close_date")
      .limit(8),
    supabase
      .from("accounts")
      .select("id, name, account_type, billing_city, updated_at")
      .eq("owner_id", user.id)
      .order("updated_at", { ascending: false })
      .limit(6),
    supabase.from("approval_requests").select("id", { count: "exact", head: true }).eq("approver_id", user.id).eq("status", "pending"),
  ]);
  const k = ((dash as { kpis?: Kpis } | null)?.kpis ?? {}) as Kpis;
  const firstName = user.fullName.split(" ")[0];
  const seesAll = user.access.isAdmin || can(user.access, "opportunities", "view_all");
  const dateText = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es-CO", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${today}T00:00:00Z`));

  // En el celular el asesor llega entre visitas: primero lo que hay que hacer hoy, después las cifras. Las
  // secciones van en una columna flexible con orden propio; desde xl vuelven a su grilla y su orden de siempre.
  return (
    <div className="inicio flex flex-col gap-5">
      <InstallBanner />
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="text-2xl font-medium tracking-[-0.01em] text-[var(--heading)]"><Tr>Inicio</Tr></h1>
        <p className="text-sm text-muted">{greeting(locale)}, {firstName} · {dateText}</p>
      </div>
      <PrepareDayCard linkToOffline />

      {Boolean(approvals) && (
        <Link href="/aprobaciones" className="glass flex items-center justify-between gap-3 px-5 py-3 no-underline hover:text-ink">
          <span className="flex items-center gap-3">
            <ObjectIcon object="approvals" size={16} />
            <span className="font-semibold">{approvals} {t(approvals === 1 ? "solicitud espera tu aprobación" : "solicitudes esperan tu aprobación")}</span>
          </span>
          <span className="flex items-center gap-1 text-sm font-semibold text-brand"><Tr>Revisar</Tr> <ArrowRight size={14} /></span>
        </Link>
      )}

      {/* En computador la meta del mes va primero, con su ritmo día a día; las cuatro cifras, debajo en una sola fila.
          La meta llega aparte: su consulta (la del pronóstico) es la más lenta y no debe frenar el resto. */}
      <div className="inicio-meta order-3 xl:order-none">
        <Suspense fallback={<div className="glass skeleton h-64" aria-hidden />}>
          <GoalPace userId={user.id} />
        </Suspense>
      </div>

      <div className="inicio-cifras order-2 grid grid-cols-2 gap-3 xl:order-none xl:grid-cols-4">
        <Suspense fallback={<div className="glass p-5"><div className="skeleton h-16" aria-hidden /></div>}>
          <SalesTile userId={user.id} seesAll={seesAll} k={k} />
        </Suspense>
        <KpiTile label="Mi pipeline abierto" {...formatMillions(k.open_amount ?? 0)} sub={`${k.open_count ?? 0} ${t(plural(k.open_count, "oportunidad · ponderado", "oportunidades · ponderado"))} ${formatCompactCurrency(k.weighted_amount ?? 0)}`} />
        <KpiTile label="Cierran este mes" value={String(k.closing_this_period ?? 0)} sub={k.overdue_close ? `${k.overdue_close} ${t("con cierre vencido")}` : t("Ninguna vencida")} tone={k.overdue_close ? "danger" : undefined} />
        <KpiTile label="Tareas vencidas" value={String(k.tasks_overdue ?? 0)} sub={k.tasks_overdue ? t("Requieren seguimiento") : t("Al día")} tone={k.tasks_overdue ? "warning" : "success"} />
      </div>

      <div className="contents xl:grid xl:grid-cols-3 xl:gap-4">
        <section className="card inicio-tabla order-4 xl:order-none xl:col-span-2">
          <div className="card-header">
            <h2 className="card-title"><Tr>Mis oportunidades abiertas</Tr></h2>
            <Link href="/oportunidades/pipeline?owner=me" className="btn btn-sm btn-ghost"><Tr>Pipeline</Tr> <ArrowRight size={14} /></Link>
          </div>
          {/* En el celular, una lista: nombre y cuenta, etapa, valor y cierre sin desplazar la tabla de lado. */}
          <ul className="divide-y divide-[var(--border)] md:hidden">
            {(opps ?? []).length === 0 && (
              <li className="px-4 py-8 text-center text-sm text-muted"><Tr>No tienes oportunidades abiertas.</Tr> <Link href="/oportunidades/nueva" className="link"><Tr>Crea una</Tr></Link>.</li>
            )}
            {(opps ?? []).map((o) => (
              <li key={o.id} className="fila-toque flex items-center gap-2 py-3 pl-4 pr-2">
                <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <IntentLink href={`/oportunidades/${o.id}`} className="link fila-toque-enlace">{o.name}<LinkPending /></IntentLink>
                    <p className="text-xs text-muted">{o.account?.name}</p>
                  </div>
                  <p className="num shrink-0 font-medium" title={formatCurrency(o.amount)}>{formatCompactCurrency(o.amount)}</p>
                </div>
                <div className="flex items-center justify-between gap-3 text-xs">
                  <StageBadge stage={o.stage as never} />
                  <span className={o.close_date < today ? "font-semibold text-danger" : "text-muted"}><Fmt date={o.close_date} /></span>
                </div>
                </div>
                <ChevronRight size={18} className="flex-none text-muted" aria-hidden />
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="table">
              <thead><tr><th><Tr>Oportunidad</Tr></th><th><Tr>Etapa</Tr></th><th><Tr>Cierre</Tr></th><th className="text-right"><Tr>Valor</Tr></th></tr></thead>
              <tbody>
                {(opps ?? []).length === 0 && (
                  <tr><td colSpan={4} className="py-8 text-center text-muted"><Tr>No tienes oportunidades abiertas.</Tr> <Link href="/oportunidades/nueva" className="link"><Tr>Crea una</Tr></Link>.</td></tr>
                )}
                {(opps ?? []).map((o) => (
                  <tr key={o.id}>
                    <td><IntentLink href={`/oportunidades/${o.id}`} className="link">{o.name}<LinkPending /></IntentLink><p className="text-xs text-muted">{o.account?.name}</p></td>
                    <td><span className="etapa-avance" style={{ "--p": `${o.stage?.probability ?? 0}%` } as React.CSSProperties}>{o.stage?.name ?? "—"}</span></td>
                    <td className={o.close_date < today ? "num font-semibold text-danger" : "num text-muted"}><Fmt date={o.close_date} /></td>
                    <td className="num text-right" title={formatCurrency(o.amount)}>{formatCompactCurrency(o.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card order-1 xl:order-none">
          <div className="card-header">
            <h2 className="card-title"><Tr>Para hoy</Tr></h2>
            <Link href="/actividades" className="btn btn-sm btn-ghost"><Tr>Agenda</Tr> <ArrowRight size={14} /></Link>
          </div>
          <ul className="divide-y divide-[var(--border)] md:px-4">
            {tasks.length === 0 && <li className="py-8 text-center text-sm text-muted"><Tr>Nada pendiente para hoy.</Tr></li>}
            {tasks.map((a) => <ActivityItem key={a.id} activity={a} openable />)}
          </ul>
        </section>
      </div>

      <div className="order-5 grid grid-cols-1 gap-4 xl:order-none xl:grid-cols-2">
        <section className="card">
          <div className="card-header"><h2 className="card-title"><Tr>Próximas reuniones</Tr></h2></div>
          <ul className="divide-y divide-[var(--border)]">
            {meetings.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted"><Tr>Sin reuniones en los próximos 7 días.</Tr></li>}
            {meetings.slice(0, 6).map((m) => (
              <li key={m.id} className="fila-toque flex items-center justify-between gap-3 px-4 py-2.5 max-md:pr-2">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold md:truncate"><IntentLink href={`/actividades/${m.id}`} className="fila-toque-enlace text-[var(--heading)] no-underline hover:underline">{m.subject}<LinkPending /></IntentLink></p>
                  <p className="truncate text-xs text-muted">{m.location ?? m.account?.name ?? ""}</p>
                </div>
                <span className="badge badge-accent whitespace-nowrap"><Fmt datetime={m.start_at} /></span>
                <ChevronRight size={18} className="flex-none text-muted md:hidden" aria-hidden />
              </li>
            ))}
          </ul>
        </section>
        <section className="card">
          <div className="card-header">
            <h2 className="card-title"><Tr>Mis cuentas recientes</Tr></h2>
            <Link href="/cuentas?scope=mine" className="btn btn-sm btn-ghost"><Tr>Ver todas</Tr> <ArrowRight size={14} /></Link>
          </div>
          <ul className="divide-y divide-[var(--border)]">
            {(recent ?? []).length === 0 && <li className="px-4 py-8 text-center text-sm text-muted"><Tr>Aún no tienes cuentas asignadas.</Tr></li>}
            {(recent ?? []).map((a) => (
              <li key={a.id} className="fila-toque flex items-center justify-between gap-3 px-4 py-2.5 max-md:pr-2">
                <div className="min-w-0 flex-1">
                  <IntentLink href={`/cuentas/${a.id}`} className="link fila-toque-enlace">{a.name}<LinkPending /></IntentLink>
                  <p className="text-xs text-muted">{[a.account_type, a.billing_city].filter(Boolean).join(" · ")}</p>
                </div>
                <span className="text-xs text-muted"><Fmt date={a.updated_at} /></span>
                <ChevronRight size={18} className="flex-none text-muted md:hidden" aria-hidden />
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
