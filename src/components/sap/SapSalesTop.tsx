"use client";

import { properName } from "@/lib/sap/proper-name";
import { useState, useTransition } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { AlVer } from "@/components/dashboard/AlVer";
import { Tr } from "@/components/ui/Tr";
import { useT } from "@/lib/i18n/client";
import { useMoney } from "@/lib/sap/currency";
import { loadSalesGroup, type SalesBranch, type SalesFilters, type SalesMarket } from "@/lib/sap/sales";

export type SalesGroup = { key: string; name: string; amount: number; prev: number | null; branches: number };

/** Participación de una parte en un total, como «12,3 %» (sin decimales desde 10 %). Vacío si no hay total. */
function pct(part: number, whole: number) {
  if (!(whole > 0) || !(part > 0)) return "";
  const p = (part / whole) * 100;
  return `${p >= 10 ? Math.round(p) : p.toFixed(1).replace(".", ",")} %`;
}

/**
 * Crecimiento frente al periodo de comparación: verde si creció, rojo y negativo si cayó.
 * Sin base para comparar (no vendió antes) dice «Nuevo»; sin datos de comparación, nada.
 */
export function Growth({ amount, prev, basis }: { amount: number; prev: number | null; basis: string }) {
  const money = useMoney();
  if (prev === null) return null;
  if (prev <= 0) return amount > 0 ? <span className="badge badge-info shrink-0" title={basis}><Tr>Nuevo</Tr></span> : null;
  const p = ((amount - prev) / prev) * 100;
  const text = `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p) >= 10 ? Math.round(Math.abs(p)) : Math.abs(p).toFixed(1).replace(".", ",")} %`;
  return (
    <span className={`num shrink-0 whitespace-nowrap text-xs font-semibold ${p < 0 ? "text-danger" : "text-success"}`} title={`${basis}: ${money.full(prev)}`}>
      {text}
    </span>
  );
}

/**
 * Clientes que más compraron, con las sucursales de un mismo cliente sumadas en una sola fila. La fila se toca para
 * filtrar los demás tableros por ese cliente; la flecha abre sus sucursales, cada una con su vendedor.
 */
export function SapSalesTop({ groups, total, from, to, owner, filters, market = null, basis, picked, onToggle }: {
  groups: SalesGroup[]; total: number; from: string; to: string; owner: string | null; filters: SalesFilters; market?: SalesMarket; basis: string;
  picked: string[]; onToggle: (key: string) => void;
}) {
  const t = useT();
  const money = useMoney();
  const [open, setOpen] = useState<Record<string, SalesBranch[] | "loading">>({});
  const [, start] = useTransition();
  const max = Math.max(1, ...groups.map((g) => g.amount));
  const expand = (key: string) => {
    if (open[key]) return setOpen(({ [key]: _closed, ...rest }) => rest);
    setOpen((prev) => ({ ...prev, [key]: "loading" }));
    start(async () => {
      const rows = await loadSalesGroup(key, from, to, owner, filters, market).catch(() => []);
      // En dólares, cada sucursal va con su valor en dólares.
      const branches = money.usd ? rows.map((b) => ({ ...b, amount: Number(b.usd ?? 0), prev: money.usdPrev ? b.prev_usd : null })) : rows;
      setOpen((prev) => (prev[key] ? { ...prev, [key]: branches } : prev));
    });
  };
  if (!groups.length) return <p className="py-6 text-center text-sm text-muted"><Tr>Sin ventas en el periodo.</Tr></p>;
  return (
    <AlVer><ul className="space-y-1.5" aria-label={t("Clientes que más compraron")}>
      {groups.map((g, i) => {
        const detail = open[g.key];
        const on = picked.includes(g.key);
        const dim = picked.length > 0 && !on;
        return (
          <li key={g.key}>
            <div className={`grid grid-cols-[1.75rem_minmax(0,1fr)] items-center rounded-lg transition-opacity ${on ? "bg-[color-mix(in_srgb,var(--brand)_10%,transparent)]" : ""} ${dim ? "opacity-45" : ""}`}>
              <button type="button" onClick={() => expand(g.key)} aria-expanded={Boolean(detail)} aria-label={`${t("Ver sucursales de")} ${g.name}`}
                className="flex h-8 w-7 items-center justify-center rounded-md text-muted hover:bg-[color-mix(in_srgb,var(--brand)_10%,transparent)]">
                {detail ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>
              <button type="button" data-testid="cliente" onClick={() => onToggle(g.key)} aria-pressed={on} title={`${money.full(g.amount)} · ${t(on ? "Toca para quitar el filtro" : "Toca para filtrar")}`}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto_3rem_4.5rem] items-center gap-2 rounded-lg px-1 py-1 text-left hover:bg-[color-mix(in_srgb,var(--brand)_6%,transparent)]">
                <span className="min-w-0">
                  <span className="flex items-baseline gap-2">
                    <span className="num w-5 shrink-0 text-xs text-muted">{i + 1}</span>
                    <span className={`truncate text-sm ${on ? "font-semibold" : "font-medium"}`}>{g.name}</span>
                    {g.branches > 1 && <span className="badge shrink-0">{g.branches} <Tr>sucursales</Tr></span>}
                  </span>
                  <span className="sala-pista mt-1" aria-hidden>
                    <span className="chart-crece-x block h-[6px] rounded-full bg-brand" style={{ width: `${Math.max(1.5, (g.amount / max) * 100)}%`, "--i": i } as React.CSSProperties} />
                  </span>
                </span>
                <span className="num whitespace-nowrap text-sm font-semibold">{money.compact(g.amount)}</span>
                <span className="num whitespace-nowrap text-right text-xs font-medium text-ink-2" data-testid="participacion">{pct(g.amount, total)}</span>
                <span className="text-right"><Growth amount={g.amount} prev={g.prev} basis={basis} /></span>
              </button>
            </div>
            {detail === "loading" && <p className="py-1 pl-9 text-xs text-muted"><Tr>Cargando…</Tr></p>}
            {Array.isArray(detail) && (
              <ul className="mb-2 ml-9 space-y-1 border-l border-line pl-3">
                {detail.map((b) => (
                  <li key={b.card_code} className="grid grid-cols-[minmax(0,1fr)_auto_3rem_4.5rem] items-baseline gap-2 pr-1 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate">
                        {b.account_id ? <Link href={`/cuentas/${b.account_id}?tab=sap`} className="link">{properName(b.customer_name) || b.card_code}</Link> : properName(b.customer_name) || b.card_code}
                      </span>
                      <span className="num block truncate text-xs text-muted">{b.card_code}{b.seller ? ` · ${properName(b.seller)}` : ""}</span>
                    </span>
                    <span className="num whitespace-nowrap" title={money.full(b.amount)}>{money.compact(b.amount)}</span>
                    <span className="num whitespace-nowrap text-right text-xs text-ink-2" data-testid="participacion-sucursal">{pct(b.amount, g.amount)}</span>
                    <span className="text-right"><Growth amount={b.amount} prev={b.prev} basis={basis} /></span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul></AlVer>
  );
}
