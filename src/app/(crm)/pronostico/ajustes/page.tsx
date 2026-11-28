import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { ShiftList, type ShiftRow } from "@/components/forecast/ShiftList";
import { Tr } from "@/components/ui/Tr";
import { createClient } from "@/lib/supabase/server";
import { can, canSystem } from "@/lib/permissions";
import { formatCompactCurrency, formatMonth, todayISO } from "@/lib/format";
import { getLocale, getT } from "@/lib/i18n/server";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Ajustes de fecha" };

/** Primer día del mes que queda `n` meses después del mes de `iso`. */
const monthPlus = (iso: string, n: number) => {
  const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 10);
};

/**
 * Ajustes de fecha del pronóstico: los pedidos abiertos que SAP ubica en un mes siguiente, para que un administrador
 * decida en qué mes deben contar cuando planeación avisa que los adelanta y la fecha en SAP no cambia.
 */
export default async function ForecastShiftPage() {
  const [user, t, locale] = await Promise.all([requireUser(), getT(), getLocale()]);
  if (!canSystem(user.access, "view_dashboards")) redirect("/inicio");
  const seesAll = user.access.isAdmin || can(user.access, "opportunities", "view_all");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("forecast_shift_candidates", seesAll ? {} : { p_user: user.id });
  const rows: ShiftRow[] = (data ?? []).map((r) => ({ ...r, amount: Number(r.amount), line_count: Number(r.line_count) }));
  const current = `${todayISO().slice(0, 7)}-01`;
  // Se puede contar en el mes en curso o en cualquiera de los seis siguientes.
  const months = Array.from({ length: 7 }, (_, i) => monthPlus(current, i));
  const adjusted = rows.filter((r) => r.target_month);
  const toCurrent = adjusted.filter((r) => r.target_month === current);
  const sum = (list: ShiftRow[]) => list.reduce((n, r) => n + r.amount, 0);
  const canAdjust = rows.some((r) => r.can_adjust);

  return (
    <div className="space-y-4">
      <div>
        <Link href="/pronostico?tipo=month" className="link inline-flex items-center gap-1 text-sm"><ChevronLeft size={15} aria-hidden /> <Tr>Pronóstico</Tr></Link>
        <h1 className="mt-1 text-xl font-medium"><Tr>Ajustes de fecha</Tr></h1>
        <p className="mt-1 max-w-[80ch] text-sm text-muted">
          <Tr>Pedidos abiertos que SAP ubica en un mes siguiente. Si planeación confirma que uno se despacha antes y la fecha en SAP no cambia, elige aquí el mes en que debe contar en el pronóstico. No se cambia nada en SAP, y el ajuste se quita solo cuando el pedido se factura o SAP corrige la fecha.</Tr>
        </p>
      </div>
      {error && <p className="error-text">{error.message}</p>}
      <dl className="grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <dt className="text-xs font-medium text-muted"><Tr>Pedidos de meses siguientes</Tr></dt>
          <dd className="num text-xl font-medium">{formatCompactCurrency(sum(rows))}</dd>
          <dd className="text-xs text-muted">{rows.length} {t(rows.length === 1 ? "pedido" : "pedidos")}</dd>
        </div>
        <div className="card p-4">
          <dt className="text-xs font-medium text-muted"><Tr>Con ajuste de fecha</Tr></dt>
          <dd className="num text-xl font-medium" data-testid="ajustado-total">{formatCompactCurrency(sum(adjusted))}</dd>
          <dd className="text-xs text-muted">{adjusted.length} {t(adjusted.length === 1 ? "pedido" : "pedidos")}</dd>
        </div>
        <div className="card p-4">
          <dt className="text-xs font-medium text-muted">{t("Adelantado a")} <span className="capitalize">{formatMonth(current.slice(0, 7), locale)}</span></dt>
          <dd className="num text-xl font-medium" data-testid="adelantado-mes">{formatCompactCurrency(sum(toCurrent))}</dd>
          <dd className="text-xs text-muted"><Tr>Es decisión comercial, no fecha de SAP.</Tr></dd>
        </div>
      </dl>
      {!canAdjust && rows.length > 0 && <p className="text-sm text-muted"><Tr>Solo un administrador puede ajustar la fecha de un pedido.</Tr></p>}
      <ShiftList rows={rows} months={months} />
    </div>
  );
}
