import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { DueList, type DueRow } from "@/components/forecast/DueList";
import { Tr } from "@/components/ui/Tr";
import { createClient } from "@/lib/supabase/server";
import { can, canSystem } from "@/lib/permissions";
import { formatCompactCurrency, formatCurrency, formatMonth } from "@/lib/format";
import { getLocale, getT } from "@/lib/i18n/server";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Clientes por pedir" };

/**
 * Clientes por pedir: los distribuidores del exterior que el pronóstico proyecta uno por uno, con cada cuánto compran y
 * cuándo les toca. Sirve para el seguimiento («ya es hora de que este cliente pida») y para que un administrador confirme
 * el mes de un cliente (cierra en lo ya pedido, le falta un valor, no compra) o lo dé de baja.
 */
export default async function DueCustomersPage() {
  const [user, t, locale] = await Promise.all([requireUser(), getT(), getLocale()]);
  if (!canSystem(user.access, "view_dashboards")) redirect("/inicio");
  const seesAll = user.access.isAdmin || can(user.access, "opportunities", "view_all");
  const supabase = await createClient();
  const [{ data, error }, { data: outsideRows }] = await Promise.all([
    supabase.rpc("forecast_due_customers", seesAll ? {} : { p_user: user.id }),
    // Los que no se proyectan uno por uno: una sola compra en 12 meses o ninguna.
    supabase.rpc("forecast_outside_customers", seesAll ? {} : { p_user: user.id }),
  ]);
  const outside = (outsideRows ?? []).map((r) => ({ ...r, sales_12: Number(r.sales_12), sales_total: Number(r.sales_total) }));
  const REASON: Record<string, { label: string; cls: string }> = {
    inactive: { label: "Sin compras en 12 meses", cls: "badge-danger" },
    single: { label: "Una compra en 12 meses", cls: "badge-warning" },
    new: { label: "Nuevo", cls: "badge-info" },
  };
  const month = (iso: string | null) => (iso ? formatMonth(iso.slice(0, 7), locale) : "—");
  const rows = (data ?? []).map((r) => ({
    ...r, ticket: Number(r.ticket), placed: Number(r.placed), projected: Number(r.projected), interval_months: Number(r.interval_months),
    dismissals: (r.dismissals ?? []) as DueRow["dismissals"],
  })) as DueRow[];
  const of = (status: DueRow["status"]) => rows.filter((r) => r.status === status);
  // Lo que suelen comprar: el valor que está en juego (lo proyectado en el mes en curso ya va reducido por los días que quedan).
  const sum = (list: DueRow[]) => list.reduce((n, r) => n + r.ticket, 0);
  const dismissed = rows.filter((r) => r.dismissals.length > 0 || r.status === "paused");
  const cards = [
    { id: "atrasados", label: "Atrasados", n: of("overdue").length, amount: sum(of("overdue")), note: "Ya pasó el mes en que les tocaba y no hay pedido." },
    { id: "este-mes", label: "Les toca este mes", n: of("due").length, amount: sum(of("due")), note: "Según su frecuencia, deberían pedir en el mes en curso." },
    { id: "bajas", label: "Confirmados o de baja", n: dismissed.length, note: "Clientes con un mes confirmado por el equipo o dados de baja." },
    { id: "fuera", label: "Fuera del análisis", n: outside.length, note: "Compraron una vez o ninguna en 12 meses.", href: "#fuera" },
  ] as { id: string; label: string; n: number; amount?: number; note: string; href?: string }[];

  return (
    <div className="space-y-4">
      <div>
        <Link href="/pronostico?tipo=month" className="link inline-flex items-center gap-1 text-sm"><ChevronLeft size={15} aria-hidden /> <Tr>Pronóstico</Tr></Link>
        <h1 className="mt-1 text-xl font-medium"><Tr>Clientes por pedir</Tr></h1>
        <p className="mt-1 max-w-[84ch] text-sm text-muted">
          <Tr>Distribuidores del exterior que el pronóstico proyecta uno por uno, según sus últimos 12 meses. El que compra casi todos los meses se proyecta cada mes; el que compra cada cierto tiempo, en el mes en que le toca: su última compra más su frecuencia. Si ya tiene un pedido puesto, no se proyecta. Si sabes que un cliente no va a pedir, dalo de baja en ese mes: deja de sumar al pronóstico y pasa al mes siguiente.</Tr>
        </p>
      </div>
      {error && <p className="error-text">{error.message}</p>}
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <div key={c.id} className="card p-4">
            <dt className="text-xs font-medium text-muted"><Tr>{c.label}</Tr></dt>
            <dd className="num text-xl font-medium" data-testid={`por-pedir-${c.id}`}>{c.amount === undefined ? c.n : formatCompactCurrency(c.amount)}</dd>
            <dd className="text-xs text-muted">{c.amount === undefined ? null : <>{c.n} {t(c.n === 1 ? "cliente" : "clientes")} · <Tr>en compras usuales</Tr> · </>}<Tr>{c.note}</Tr>
              {c.href && c.n > 0 && <> <a href={c.href} className="link"><Tr>Ver la lista</Tr></a></>}</dd>
          </div>
        ))}
      </dl>
      {!rows.some((r) => r.can_adjust) && rows.length > 0 && <p className="text-sm text-muted"><Tr>Solo un administrador puede dar de baja a un cliente de la proyección.</Tr></p>}
      {rows.length === 0 && !error
        ? <p className="card p-8 text-center text-sm text-muted"><Tr>Todavía no hay distribuidores del exterior con compras suficientes para proyectarlos uno por uno.</Tr></p>
        : <DueList rows={rows} />}
      {outside.length > 0 && (
        <section id="fuera" className="card scroll-mt-24 overflow-hidden" aria-label={t("Fuera del análisis")}>
          <div className="card-header flex-wrap gap-2">
            <h2 className="card-title"><Tr>Fuera del análisis</Tr></h2>
            <span className="text-xs text-muted">{outside.length} {t(outside.length === 1 ? "cliente" : "clientes")}</span>
          </div>
          <p className="max-w-[84ch] px-4 pt-3 text-xs text-muted">
            <Tr>Distribuidores del exterior con historia de ventas que no se proyectan uno por uno, porque en los últimos 12 meses compraron una sola vez o ninguna: su frecuencia es mayor a un año, dejaron de comprar o son nuevos. Lo que compraron en esos 12 meses suma a la bolsa de ocasionales y nuevos. La historia de ventas empieza en enero de 2025.</Tr>
          </p>
          <div className="mt-2 max-h-[28rem] overflow-auto">
            <table className="table">
              <thead className="sticky top-0 z-[1] bg-[var(--surface)]">
                <tr>
                  <th><Tr>Cliente</Tr></th>
                  <th><Tr>Motivo</Tr></th>
                  <th><Tr>Última compra</Tr></th>
                  <th className="hidden text-right md:table-cell"><Tr>Meses con compra</Tr></th>
                  <th className="hidden text-right sm:table-cell"><Tr>Ventas 12 meses</Tr></th>
                  <th className="text-right"><Tr>Ventas en la historia</Tr></th>
                </tr>
              </thead>
              <tbody>
                {outside.map((r) => (
                  <tr key={r.unit_key} data-testid="cliente-fuera">
                    <td className="max-w-[14rem] sm:max-w-80">
                      <span className="block truncate font-medium" title={r.name}>{r.name}</span>
                      <span className="block truncate text-xs text-muted">{[r.country, r.seller].filter(Boolean).join(" · ") || "—"}</span>
                    </td>
                    <td><span className={`badge ${REASON[r.reason]?.cls ?? ""}`}><Tr>{REASON[r.reason]?.label ?? r.reason}</Tr></span></td>
                    <td className="whitespace-nowrap">
                      <span className="block capitalize">{month(r.last_month)}</span>
                      <span className="block text-xs text-muted">{r.months_since} {t(r.months_since === 1 ? "mes sin comprar" : "meses sin comprar")}</span>
                    </td>
                    <td className="num hidden text-right md:table-cell">{r.purchase_months}</td>
                    <td className="num hidden text-right sm:table-cell" title={formatCurrency(r.sales_12)}>{r.sales_12 ? formatCompactCurrency(r.sales_12) : "—"}</td>
                    <td className="num text-right font-semibold" title={formatCurrency(r.sales_total)}>{formatCompactCurrency(r.sales_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
