"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PERIODS } from "@/lib/periods";
import { useT } from "@/lib/i18n/client";
import { chooseCurrency, useCurrency, type Currency } from "@/lib/sap/currency";

export function DashboardFilters({ period, from, to, owner, market, currency, users, canPickOwner }: {
  period: string; from: string; to: string; owner: string; market: string;
  /** Moneda de las cifras del mercado internacional. */
  currency: Currency;
  users: { id: string; name: string }[]; canPickOwner: boolean;
}) {
  const router = useRouter();
  const t = useT();
  const pathname = usePathname();
  const params = useSearchParams();
  const set = (patch: Record<string, string | null>) => {
    const qs = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? qs.set(k, v) : qs.delete(k)));
    router.push(`${pathname}?${qs}`);
  };
  const shown = useCurrency(currency);
  // Los tableros cambian de una vez, sin esperar al servidor, y la moneda se recuerda para la próxima visita.
  const pickCurrency = (next: Currency) => {
    chooseCurrency(next);
    set({ moneda: next.toLowerCase() });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Periodo" className="select w-auto" value={period}
        onChange={(e) => set({ periodo: e.target.value, desde: e.target.value === "custom" ? from : null, hasta: e.target.value === "custom" ? to : null })}>
        {Object.entries(PERIODS).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
      </select>
      {period === "custom" && (
        <>
          <input type="date" aria-label="Desde" className="input w-auto" defaultValue={from} onChange={(e) => e.target.value && set({ desde: e.target.value })} />
          <input type="date" aria-label="Hasta" className="input w-auto" defaultValue={to} onChange={(e) => e.target.value && set({ hasta: e.target.value })} />
        </>
      )}
      {canPickOwner && (
        <select aria-label="Asesor" className="select w-auto" value={owner} onChange={(e) => set({ asesor: e.target.value === "all" ? null : e.target.value })}>
          <option value="all">{t("Todo el equipo")}</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      )}
      {/* Mercado: aplica a las ventas reales de SAP. */}
      <select aria-label={t("Mercado")} className="select w-auto" value={market} onChange={(e) => { chooseCurrency(null); set({ mercado: e.target.value === "all" ? null : e.target.value }); }}>
        <option value="all">{t("Todos los mercados")}</option>
        <option value="nacional">{t("Nacional")}</option>
        <option value="internacional">{t("Internacional")}</option>
      </select>
      {/* Solo en el mercado internacional: las cifras en dólares (como se negocia) o en pesos (como entra a la compañía). */}
      {market === "internacional" && (
        <div className="segmented" role="group" aria-label={t("Moneda de las cifras")} data-testid="selector-moneda">
          {(["USD", "COP"] as const).map((c) => (
            <button key={c} type="button" aria-pressed={shown === c} onClick={() => pickCurrency(c)}
              title={t(c === "USD" ? "En dólares, con la TRM del día de cada factura" : "En pesos, como se facturó")}
              className={`btn btn-sm border-0 ${shown === c ? "bg-brand text-[var(--brand-contrast)] hover:bg-brand" : "btn-ghost"}`}>{c}</button>
          ))}
        </div>
      )}
    </div>
  );
}
