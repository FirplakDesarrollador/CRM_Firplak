import { ColumnChart } from "@/components/dashboard/Charts";
import { Tr } from "@/components/ui/Tr";
import { createClient } from "@/lib/supabase/server";
import { TrendingDown, TrendingUp, Minus } from "lucide-react";
import { formatCompactCurrency, formatCurrency, formatMonth, formatNumber } from "@/lib/format";
import { getLocale, getT } from "@/lib/i18n/server";
import { loadCustomerHealth, loadSalesSummary, type SalesMarket } from "@/lib/sap/sales";
import { NO_FILTERS } from "@/lib/sap/filters";
import type { Currency } from "@/lib/sap/currency";
import { SapSalesExplorer } from "./SapSalesExplorer";

/** Ventas reales de SAP (facturación neta) del periodo; los gráficos se filtran entre sí (ver SapSalesExplorer). */
export async function SapSalesSection({ from, to, owner, market = null, currency = "COP", canLinkSellers = false, sellerGoals }: {
  from: string; to: string; owner: string | null; market?: SalesMarket; currency?: Currency; canLinkSellers?: boolean;
  sellerGoals?: { elapsed: number; byUser: Record<string, number> };
}) {
  const [summary, health] = await Promise.all([loadSalesSummary(from, to, owner, NO_FILTERS, market), loadCustomerHealth(owner, NO_FILTERS, market).catch(() => null)]);
  // Sin ninguna carga del agente no hay nada que mostrar.
  if (!summary?.loaded_at) return null;
  // La clave reinicia la selección cuando cambia el periodo o el asesor.
  return <SapSalesExplorer key={`${from}/${to}/${owner ?? ""}/${market ?? ""}`} initial={summary} initialHealth={health} from={from} to={to} owner={owner} market={market} currency={currency} canLinkSellers={canLinkSellers} sellerGoals={sellerGoals} />;
}

/** Ventas de una cuenta en los últimos doce meses; una cuenta principal suma las de sus sucursales. */
export async function SapAccountSales({ accountId }: { accountId: string }) {
  const [supabase, t, locale] = await Promise.all([createClient(), getT(), getLocale()]);
  const { data } = await supabase.rpc("sap_account_sales", { p_account: accountId });
  const rows = (data ?? []).map((r) => ({ month: r.month, amount: Number(r.amount), branches: Number(r.branches) }));
  if (!rows.length) return null;
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  const branches = Math.max(...rows.map((r) => r.branches));
  // El mes en curso va a medias: no entra en la tendencia.
  const partialLast = rows[rows.length - 1].month.slice(0, 7) === new Date().toISOString().slice(0, 7);
  const direction = salesDirection(rows.slice(0, partialLast ? -1 : undefined).map((r) => Math.max(0, r.amount)));
  const DirIcon = direction === null ? null : direction.kind === "up" ? TrendingUp : direction.kind === "down" ? TrendingDown : Minus;
  return (
    <section className="card overflow-hidden">
      <div className="card-header flex-wrap gap-2">
        <h2 className="card-title"><Tr>Ventas facturadas, últimos 12 meses</Tr></h2>
        <span className="text-sm"><span className="num font-medium">{formatCurrency(total)}</span>{branches > 1 && <span className="text-muted"> · {t("suma de")} {branches} {t("sucursales")}</span>}</span>
      </div>
      <div className="p-4">
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {direction && DirIcon && (
            <span className={`badge ${direction.kind === "up" ? "badge-success" : direction.kind === "down" ? "badge-danger" : ""} gap-1`} data-testid="tendencia-ventas"
              title={t("Promedio de los últimos 3 meses completos frente a los 3 anteriores")}>
              <DirIcon size={13} aria-hidden /> {t(direction.kind === "up" ? "Tendencia al alza" : direction.kind === "down" ? "Tendencia a la baja" : "Tendencia estable")}
              {direction.kind !== "flat" && <span className="num">{direction.pct > 0 ? "+" : "−"}{formatNumber(Math.abs(Math.round(direction.pct)))} %</span>}
            </span>
          )}
          <span><Tr>Cifras sobre cada mes en millones de pesos, sin IVA.</Tr></span>
        </div>
        <ColumnChart format={formatCompactCurrency} barLabel={(v) => formatNumber(Math.round(v / 1e6))}
          trend={{ label: t("Media móvil de 3 meses"), average: t("Promedio del periodo"), skipLast: partialLast }} items={rows.map((r) => ({ key: r.month, label: formatMonth(r.month, locale), value: Math.max(0, r.amount) }))} />
      </div>
    </section>
  );
}

/**
 * Hacia dónde van las ventas: promedio de los tres últimos meses completos frente al de los tres anteriores.
 * Nulo con menos de seis meses o sin ventas en la base de comparación; dentro de ±5 % se considera estable.
 */
function salesDirection(values: number[]): { kind: "up" | "down" | "flat"; pct: number } | null {
  if (values.length < 6) return null;
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const before = mean(values.slice(-6, -3));
  if (before <= 0) return null;
  const pct = (mean(values.slice(-3)) / before - 1) * 100;
  return { kind: pct > 5 ? "up" : pct < -5 ? "down" : "flat", pct };
}
