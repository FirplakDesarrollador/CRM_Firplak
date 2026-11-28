import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { DueList, type DueRow } from "@/components/forecast/DueList";
import { Tr } from "@/components/ui/Tr";
import { createClient } from "@/lib/supabase/server";
import { can, canSystem } from "@/lib/permissions";
import { formatCompactCurrency } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Clientes por pedir" };

/**
 * Clientes por pedir: los distribuidores del exterior que el pronóstico proyecta uno por uno, con cada cuánto compran y
 * cuándo les toca. Sirve para el seguimiento («ya es hora de que este cliente pida») y para que un administrador dé de
 * baja en un mes al que se sabe que no va a pedir.
 */
export default async function DueCustomersPage() {
  const [user, t] = await Promise.all([requireUser(), getT()]);
  if (!canSystem(user.access, "view_dashboards")) redirect("/inicio");
  const seesAll = user.access.isAdmin || can(user.access, "opportunities", "view_all");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("forecast_due_customers", seesAll ? {} : { p_user: user.id });
  const rows = (data ?? []).map((r) => ({
    ...r, ticket: Number(r.ticket), placed: Number(r.placed), projected: Number(r.projected), interval_months: Number(r.interval_months),
    dismissals: (r.dismissals ?? []) as DueRow["dismissals"],
  })) as DueRow[];
  const of = (status: DueRow["status"]) => rows.filter((r) => r.status === status);
  // Lo que suelen comprar: el valor que está en juego (lo proyectado en el mes en curso ya va reducido por los días que quedan).
  const sum = (list: DueRow[]) => list.reduce((n, r) => n + r.ticket, 0);
  const dismissed = rows.filter((r) => r.dismissals.length > 0);
  const cards = [
    { id: "atrasados", label: "Atrasados", list: of("overdue"), note: "Ya pasó el mes en que les tocaba y no hay pedido." },
    { id: "este-mes", label: "Les toca este mes", list: of("due"), note: "Según su frecuencia, deberían pedir en el mes en curso." },
    { id: "bajas", label: "Con baja", list: dismissed, note: "Meses en que se decidió no proyectarlos.", count: true },
  ];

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
      <dl className="grid gap-3 sm:grid-cols-3">
        {cards.map((c) => (
          <div key={c.id} className="card p-4">
            <dt className="text-xs font-medium text-muted"><Tr>{c.label}</Tr></dt>
            <dd className="num text-xl font-medium" data-testid={`por-pedir-${c.id}`}>{c.count ? c.list.length : formatCompactCurrency(sum(c.list))}</dd>
            <dd className="text-xs text-muted">{c.count ? null : <>{c.list.length} {t(c.list.length === 1 ? "cliente" : "clientes")} · <Tr>en compras usuales</Tr> · </>}<Tr>{c.note}</Tr></dd>
          </div>
        ))}
      </dl>
      {!rows.some((r) => r.can_adjust) && rows.length > 0 && <p className="text-sm text-muted"><Tr>Solo un administrador puede dar de baja a un cliente de la proyección.</Tr></p>}
      {rows.length === 0 && !error
        ? <p className="card p-8 text-center text-sm text-muted"><Tr>Todavía no hay distribuidores del exterior con compras suficientes para proyectarlos uno por uno.</Tr></p>
        : <DueList rows={rows} />}
    </div>
  );
}
