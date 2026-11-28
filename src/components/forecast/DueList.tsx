"use client";

import { useState, useTransition } from "react";
import { Tr } from "@/components/ui/Tr";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatCompactCurrency, formatCurrency, formatMonth } from "@/lib/format";
import { saveStatDismissal } from "@/lib/goals/actions";

export type DueRow = {
  unit_key: string; name: string; country: string | null; seller: string | null; kind: "monthly" | "periodic"; interval_months: number;
  ticket: number; last_month: string | null; due_month: string | null; ordered_month: string | null; next_month: string | null;
  status: "monthly" | "ordered" | "overdue" | "due" | "upcoming"; placed: number; projected: number;
  dismissals: { month: string; note: string | null }[]; can_adjust: boolean;
};

const ym = (iso: string) => iso.slice(0, 7);
const BADGE: Record<DueRow["status"], { label: string; cls: string }> = {
  overdue: { label: "Atrasado", cls: "badge-danger" },
  due: { label: "Le toca este mes", cls: "badge-warning" },
  ordered: { label: "Ya pidió", cls: "badge-success" },
  upcoming: { label: "Más adelante", cls: "" },
  monthly: { label: "Compra mensual", cls: "badge-info" },
};

/** Un cliente: cada cuánto compra, cuándo le toca, lo que se proyecta y, para quien puede, la baja del mes. */
function Row({ row }: { row: DueRow }) {
  const t = useT();
  const locale = useLocale();
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, start] = useTransition();
  const month = (iso: string | null) => (iso ? formatMonth(ym(iso), locale) : "—");
  const act = (iso: string, dismissed: boolean) => start(async () => {
    const r = await saveStatDismissal(row.unit_key, iso, dismissed, dismissed ? note : "");
    setMessage({ ok: Boolean(r.ok), text: r.message ?? "" });
    if (r.ok) setNote("");
  });
  const badge = BADGE[row.status];
  return (
    <li className="grid gap-x-4 gap-y-2 px-4 py-3 lg:grid-cols-[minmax(0,1.4fr)_9rem_9rem_10rem_minmax(0,1.5fr)] lg:items-center" aria-label={row.name} data-testid="cliente-por-pedir">
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="truncate font-medium">{row.name}</span>
          <span className={`badge ${badge.cls}`}><Tr>{badge.label}</Tr></span>
        </p>
        <p className="truncate text-xs text-muted">{[row.country, row.seller].filter(Boolean).join(" · ") || "—"}</p>
      </div>
      <div className="text-sm">
        <p className="text-xs text-muted"><Tr>Frecuencia</Tr></p>
        <p className="font-medium">{row.kind === "monthly" ? t("Todos los meses") : `${t("Cada")} ${row.interval_months} ${t("meses")}`}</p>
        <p className="text-xs text-muted">{t("Última compra:")} <span className="capitalize">{month(row.last_month)}</span></p>
      </div>
      <div className="text-sm">
        <p className="text-xs text-muted"><Tr>{row.status === "ordered" ? "Pedido puesto en" : "Se proyecta en"}</Tr></p>
        <p className="font-medium capitalize" data-testid="le-toca">{month(row.status === "ordered" ? row.ordered_month : row.next_month)}</p>
        {row.status === "overdue" && row.due_month && <p className="text-xs text-danger">{t("Le tocaba en")} <span className="capitalize">{month(row.due_month)}</span></p>}
        {row.status === "ordered" && <p className="text-xs text-muted">{t("Siguiente:")} <span className="capitalize">{month(row.next_month)}</span></p>}
      </div>
      <div className="text-sm lg:text-right">
        <p className="num font-semibold" title={formatCurrency(row.projected)}>{row.status === "ordered" ? "—" : formatCompactCurrency(row.projected)}</p>
        <p className="text-xs text-muted">{t(row.kind === "monthly" ? "Promedio:" : "Compra usual:")} <span className="num">{formatCompactCurrency(row.ticket)}</span></p>
      </div>
      <div className="min-w-0 space-y-1.5">
        {row.can_adjust && row.next_month && row.status !== "ordered" && (
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <input className="input" aria-label={`${t("Razón")} · ${row.name}`} placeholder={t("Razón (quién lo confirmó)")} value={note} maxLength={200}
              onChange={(e) => { setNote(e.target.value); setMessage(null); }} />
            <button type="button" className="btn btn-sm" disabled={saving} onClick={() => act(row.next_month!, true)}>
              {saving ? t("Guardando…") : <>{t("Dar de baja en")} <span className="capitalize">{month(row.next_month)}</span></>}
            </button>
          </div>
        )}
        {row.dismissals.map((d) => (
          <p key={d.month} className="flex flex-wrap items-baseline gap-x-2 text-xs" data-testid="baja">
            <span className="text-muted">{t("De baja en")} <span className="capitalize">{month(d.month)}</span>{d.note ? ` · ${d.note}` : ""}</span>
            {row.can_adjust && <button type="button" className="link" disabled={saving} onClick={() => act(d.month, false)}>{t("Restaurar")}</button>}
          </p>
        ))}
        {message && <p className={`text-xs ${message.ok ? "text-success" : "text-danger"}`} aria-live="polite">{t(message.text)}</p>}
      </div>
    </li>
  );
}

/** Clientes del exterior de Canal Distribución que se proyectan uno por uno, con buscador y filtro de los que piden ya. */
export function DueList({ rows }: { rows: DueRow[] }) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [onlyNow, setOnlyNow] = useState(false);
  const shown = rows.filter((r) => {
    if (onlyNow && r.status !== "overdue" && r.status !== "due") return false;
    if (!query.trim()) return true;
    const text = `${r.name} ${r.country ?? ""} ${r.seller ?? ""}`.toLowerCase();
    return query.toLowerCase().trim().split(/\s+/).every((w) => text.includes(w));
  });
  return (
    <section className="card overflow-hidden" aria-label={t("Clientes por pedir")}>
      <div className="card-header flex-wrap gap-2">
        <h2 className="card-title"><Tr>Clientes del exterior</Tr></h2>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" className="input w-64" aria-label={t("Buscar cliente, país o asesor")} placeholder={t("Buscar cliente, país o asesor")} value={query} onChange={(e) => setQuery(e.target.value)} />
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={onlyNow} onChange={(e) => setOnlyNow(e.target.checked)} /> <Tr>Solo los que deben pedir ya</Tr></label>
        </div>
      </div>
      <p className="px-4 pt-3 text-xs text-muted" aria-live="polite">{shown.length} {t(shown.length === 1 ? "cliente" : "clientes")}</p>
      {shown.length === 0
        ? <p className="p-8 text-center text-sm text-muted"><Tr>No hay clientes con esos filtros.</Tr></p>
        : <ul className="divide-y divide-line">{shown.map((r) => <Row key={`${r.unit_key}/${r.next_month}/${r.dismissals.length}`} row={r} />)}</ul>}
    </section>
  );
}
