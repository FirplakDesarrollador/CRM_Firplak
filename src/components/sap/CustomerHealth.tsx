"use client";

import { properName } from "@/lib/sap/proper-name";
import { Tr } from "@/components/ui/Tr";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatMonth, formatNumber } from "@/lib/format";
import { useMoney } from "@/lib/sap/currency";
import type { CustomerHealth as Health, HealthStatus } from "@/lib/sap/sales";

/** Los cuatro estados de un cliente con ritmo de compra, del mejor al peor. El color nunca va solo: lleva su nombre. */
const STATES: { key: Exclude<HealthStatus, "occasional">; label: string; color: string; badge: string }[] = [
  { key: "active", label: "Al día", color: "var(--olive)", badge: "badge-success" },
  { key: "risk", label: "En riesgo", color: "var(--amber)", badge: "badge-warning" },
  { key: "inactive", label: "Inactivos", color: "var(--danger)", badge: "badge-danger" },
  { key: "lost", label: "Perdidos", color: "var(--muted)", badge: "" },
];
const ONE: Record<string, string> = { risk: "En riesgo", inactive: "Inactivo", lost: "Perdido" };

/**
 * Salud de la base de clientes: cada cliente se mide contra su propia frecuencia de compra de los últimos 12 meses
 * (el nacional compra casi cada mes; el exterior, por ciclos). No depende del periodo elegido arriba.
 */
export function CustomerHealth({ health }: { health: Health }) {
  const t = useT();
  const locale = useLocale();
  const money = useMoney();
  const formatCompactCurrency = money.compact;
  const of = (key: HealthStatus) => health.groups.find((g) => g.key === key);
  const count = (key: HealthStatus) => Number(of(key)?.customers ?? 0);
  const amount = (key: HealthStatus) => Math.max(0, Number(of(key)?.amount ?? 0));
  // La base que se mide: quienes tienen ritmo (2 o más meses de compra) y quienes lo tenían y se fueron.
  const base = STATES.reduce((n, s) => n + count(s.key), 0);
  if (base === 0) return null;
  const upToDate = Math.round((count("active") / base) * 100);
  const exposed = amount("risk") + amount("inactive");
  const occasional = count("occasional");
  // Los 12 meses que se miran terminan en el mes anterior al de referencia.
  const [y, m] = health.ref.split("-").map(Number);
  const until = formatMonth(m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`, locale);
  const every = (n: number | null) => (n === null ? null : n <= 1 ? t("Compra cada mes") : `${t("Compra cada")} ${n} ${t("meses")}`);
  return (
    <section className="card" data-tablero data-testid="salud-clientes">
      <div className="card-header flex-wrap gap-2">
        <h3 className="card-title"><Tr>Salud de la base de clientes</Tr></h3>
        <span className="text-xs text-muted"><Tr>Por la frecuencia de compra de cada cliente</Tr> · <Tr>12 meses hasta</Tr> {until}</span>
      </div>
      {/* Una sola columna que no crece con el contenido: en celular un nombre largo se corta, no ensancha la tarjeta. */}
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 p-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="min-w-0">
          <p className="kpi-value"><span className="num">{upToDate} %</span><span className="kpi-unit"><Tr>de los clientes con ritmo de compra está al día</Tr></span></p>
          <div className="mt-4 flex h-3 gap-0.5 overflow-hidden rounded-full" role="img"
            aria-label={STATES.map((s) => `${t(s.label)}: ${count(s.key)}`).join(", ")}>
            {STATES.filter((s) => count(s.key) > 0).map((s) => (
              <span key={s.key} className="h-full min-w-1 rounded-[2px] transition-all duration-700" style={{ flexGrow: count(s.key), flexBasis: 0, background: s.color }} />
            ))}
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4">
            {STATES.map((s) => (
              <div key={s.key} data-estado={s.key}>
                <dt className="flex items-center gap-1.5 text-xs text-muted"><span className="h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden /><Tr>{s.label}</Tr></dt>
                <dd className="mt-0.5">
                  <span className="num text-xl font-medium">{formatNumber(count(s.key))}</span>
                  <span className="ml-1.5 text-xs text-muted">{formatCompactCurrency(amount(s.key))} {t(s.key === "lost" ? "compraban al año" : "en 12 meses")}</span>
                </dd>
              </div>
            ))}
          </dl>
          {exposed > 0 && (
            <p className="mt-4 text-sm" data-testid="venta-expuesta">
              <b className="num font-medium" style={{ color: "var(--amber)" }}>{formatCompactCurrency(exposed)}</b>{" "}
              <span className="text-muted"><Tr>de venta anual está en clientes que ya dejaron pasar una compra.</Tr></span>
            </p>
          )}
        </div>
        <div className="min-w-0">
          <h4 className="eyebrow"><Tr>A quién atender primero</Tr></h4>
          {health.list.length === 0 ? <p className="mt-3 text-sm text-muted"><Tr>Ningún cliente con ritmo de compra se ha atrasado.</Tr></p> : (
            <div className="scroll-lista mt-2 max-h-[21rem]">
              <ul aria-label={t("A quién atender primero")}>
                {health.list.map((c) => (
                  <li key={c.key} className="sala-fila flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="min-w-0 max-w-full truncate font-medium" title={properName(c.name ?? c.key)}>{properName(c.name ?? c.key)}</span>
                        <span className={`badge ${STATES.find((s) => s.key === c.status)?.badge ?? ""}`}>{t(ONE[c.status] ?? c.status)}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-muted">
                        {[every(c.interval), c.last && `${t("última compra")} ${formatMonth(c.last, locale)}`,
                          c.gap !== null && `${c.gap} ${t(c.gap === 1 ? "mes sin comprar" : "meses sin comprar")}`].filter(Boolean).join(" · ").replace(/^./, (ch) => ch.toUpperCase())}
                      </p>
                    </div>
                    <p className="shrink-0 text-right">
                      <span className="num font-medium">{formatCompactCurrency(Number(c.amount))}</span>
                      <span className="block text-xs text-muted">{t(c.status === "lost" ? "compraba al año" : "en 12 meses")}</span>
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
      <p className="border-t border-line px-4 py-3 text-xs text-muted">
        <Tr>Cada cliente se compara con su propio ritmo de los últimos 12 meses: en riesgo si ya se le pasó una compra, inactivo si se le pasaron dos, perdido si compraba y lleva 12 meses sin comprar.</Tr>{" "}
        {occasional > 0 && <>{formatNumber(occasional)} {t(occasional === 1 ? "cliente con una sola compra en 12 meses va aparte: no tiene ritmo que medir." : "clientes con una sola compra en 12 meses van aparte: no tienen ritmo que medir.")}{" "}</>}
        <Tr>No cambia con el periodo ni con los meses elegidos.</Tr>
      </p>
    </section>
  );
}
