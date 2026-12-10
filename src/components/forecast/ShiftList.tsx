"use client";

import { useMemo, useState, useTransition } from "react";
import { Tr } from "@/components/ui/Tr";
import { useLocale, useT } from "@/lib/i18n/client";
import { formatCompactCurrency, formatCurrency, formatDate, formatMonth } from "@/lib/format";
import { loadStatForOrder, saveBacklogOverride, saveStatConfirmation, type StatForOrder } from "@/lib/goals/actions";

export type ShiftRow = {
  doc_entry: number; doc_num: string | null; customer_name: string | null; seller: string | null; channel: string | null; segment: string | null;
  source_month: string; amount: number; line_count: number; sap_first: string; sap_last: string;
  target_month: string | null; note: string | null; adjusted_by: string | null; adjusted_at: string | null; can_adjust: boolean;
};

const ym = (iso: string) => iso.slice(0, 7);

/** Una fila: el pedido, su mes según SAP y, para quien puede ajustar, el mes en que debe contar y la razón. */
function Row({ row, months }: { row: ShiftRow; months: string[] }) {
  const t = useT();
  const locale = useLocale();
  const [target, setTarget] = useState(row.target_month ?? "");
  const [note, setNote] = useState(row.note ?? "");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, start] = useTransition();
  const dirty = target !== (row.target_month ?? "") || note !== (row.note ?? "");
  // Tras mover el pedido a un mes en que la estadística todavía proyecta compra de ese cliente, se pregunta si con
  // este pedido ya completó su compra: así el mes no queda inflado con un faltante que el cliente no va a pedir.
  const [ask, setAsk] = useState<StatForOrder | null>(null);
  const [remaining, setRemaining] = useState<string | null>(null);
  const save = () => start(async () => {
    const r = await saveBacklogOverride(row.doc_entry, row.source_month, target || null, note);
    setMessage({ ok: Boolean(r.ok), text: r.message ?? "" });
    setRemaining(null);
    setAsk(r.ok && target ? await loadStatForOrder(row.doc_entry, target).catch(() => null) : null);
  });
  const confirm = (mode: "closed" | "remaining") => start(async () => {
    if (!ask) return;
    const r = await saveStatConfirmation(ask.unit_key, ask.month_start, mode, remaining ?? "", note);
    setMessage({ ok: Boolean(r.ok), text: r.message ?? "" });
    if (r.ok) { setAsk(null); setRemaining(null); }
  });
  const label = `${t("Pedido")} ${row.doc_num ?? row.doc_entry}`;
  return (
    <li className={`grid gap-x-4 gap-y-2 px-4 py-3 lg:grid-cols-[minmax(0,1.5fr)_8rem_7rem_minmax(0,1.6fr)] lg:items-center ${row.target_month ? "bg-[color-mix(in_srgb,var(--brand)_5%,transparent)]" : ""}`}
      aria-label={label}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="num font-medium">{label}</span>
          {row.target_month && <span className="badge badge-info"><Tr>Ajustado</Tr></span>}
        </p>
        <p className="truncate text-sm">{row.customer_name ?? "—"}</p>
        <p className="truncate text-xs text-muted">{[row.seller, row.channel, row.segment].filter(Boolean).join(" · ")}</p>
      </div>
      <div className="text-sm">
        <p className="text-xs text-muted"><Tr>Según SAP</Tr></p>
        <p className="font-medium capitalize">{formatMonth(ym(row.source_month), locale)}</p>
        <p className="num text-xs text-muted">{row.sap_first === row.sap_last ? formatDate(row.sap_first, locale) : `${formatDate(row.sap_first, locale)} – ${formatDate(row.sap_last, locale)}`}</p>
      </div>
      <div className="text-sm lg:text-right">
        <p className="num font-semibold" title={formatCurrency(row.amount)}>{formatCompactCurrency(row.amount)}</p>
        <p className="text-xs text-muted">{row.line_count} {t(row.line_count === 1 ? "línea" : "líneas")}</p>
      </div>
      {row.can_adjust ? (
        <div className="grid gap-2 sm:grid-cols-[9.5rem_minmax(0,1fr)_auto] sm:items-center">
          <select className="select" aria-label={`${t("Contar en")} · ${label}`} value={target} onChange={(e) => { setTarget(e.target.value); setMessage(null); }}>
            <option value="">{t("Según SAP")}</option>
            {months.filter((m) => ym(m) !== ym(row.source_month)).map((m) => <option key={m} value={m}>{formatMonth(ym(m), locale)}</option>)}
          </select>
          <input className="input" aria-label={`${t("Razón")} · ${label}`} placeholder={t("Razón (quién lo confirmó)")} value={note} maxLength={200}
            onChange={(e) => { setNote(e.target.value); setMessage(null); }} />
          <button type="button" className="btn btn-primary btn-sm" disabled={!dirty || saving} onClick={save}>{t(saving ? "Guardando…" : "Guardar")}</button>
          <p className="text-xs sm:col-span-3" aria-live="polite">
            {message ? <span className={message.ok ? "text-success" : "text-danger"}>{t(message.text)}</span>
              : row.target_month && row.adjusted_by ? <span className="text-muted">{t("Ajustado por")} {row.adjusted_by}{row.adjusted_at ? ` · ${formatDate(row.adjusted_at.slice(0, 10), locale)}` : ""}</span> : null}
          </p>
          {ask && (
            <div className="space-y-2 rounded-lg border border-line p-3 text-sm sm:col-span-3" role="group" aria-label={t("Confirmar el mes del cliente")} data-testid="confirmar-mes">
              <p>
                {t("Con este pedido,")} <b className="font-medium">{ask.name}</b> {t("¿ya completó su compra de")} <span className="capitalize">{formatMonth(ym(ask.month_start), locale)}</span>?{" "}
                <span className="text-muted">{t("Lleva pedidos por")} <span className="num">{formatCompactCurrency(ask.placed)}</span> {t("y la estadística todavía suma")} <span className="num">{formatCompactCurrency(ask.projected)}</span>.</span>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => confirm("closed")}>{t("Sí, cierra en lo ya pedido")}</button>
                {remaining === null
                  ? <button type="button" className="btn btn-sm" disabled={saving} onClick={() => setRemaining("")}>{t("Falta por pedir…")}</button>
                  : <>
                      <input className="input num w-44" inputMode="numeric" autoFocus aria-label={t("Valor que falta por pedir")} placeholder={t("Valor que falta por pedir")} value={remaining} onChange={(e) => setRemaining(e.target.value)} />
                      <button type="button" className="btn btn-sm" disabled={saving || !remaining.trim()} onClick={() => confirm("remaining")}>{t("Guardar")}</button>
                    </>}
                <button type="button" className="link text-sm" disabled={saving} onClick={() => { setAsk(null); setRemaining(null); }}>{t("Dejar la estadística")}</button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm">
          {row.target_month
            ? <><span className="text-muted"><Tr>Cuenta en</Tr></span> <span className="font-medium capitalize">{formatMonth(ym(row.target_month), locale)}</span>{row.note ? <span className="text-muted"> · {row.note}</span> : null}</>
            : <span className="text-muted"><Tr>Sin ajuste</Tr></span>}
        </p>
      )}
    </li>
  );
}

/** Pedidos abiertos de los meses siguientes, para decidir en qué mes cuentan. Con buscador y filtros por mes. */
export function ShiftList({ rows, months }: { rows: ShiftRow[]; months: string[] }) {
  const t = useT();
  const locale = useLocale();
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState("");
  const [onlyAdjusted, setOnlyAdjusted] = useState(false);
  const sources = useMemo(() => [...new Set(rows.map((r) => r.source_month))].sort(), [rows]);
  const shown = rows.filter((r) => {
    if (month && r.source_month !== month) return false;
    if (onlyAdjusted && !r.target_month) return false;
    if (!query.trim()) return true;
    const text = `${r.doc_num ?? ""} ${r.customer_name ?? ""} ${r.seller ?? ""} ${r.channel ?? ""} ${r.segment ?? ""}`.toLowerCase();
    return query.toLowerCase().trim().split(/\s+/).every((w) => text.includes(w));
  });
  const total = shown.reduce((n, r) => n + r.amount, 0);
  return (
    <section className="card overflow-hidden" aria-label={t("Pedidos de los meses siguientes")}>
      <div className="card-header flex-wrap gap-2">
        <h2 className="card-title"><Tr>Pedidos de los meses siguientes</Tr></h2>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" className="input w-52" aria-label={t("Buscar pedido o cliente")} placeholder={t("Buscar pedido o cliente")} value={query} onChange={(e) => setQuery(e.target.value)} />
          <select className="select w-auto" aria-label={t("Mes según SAP")} value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="">{t("Todos los meses")}</option>
            {sources.map((m) => <option key={m} value={m}>{formatMonth(ym(m), locale)}</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={onlyAdjusted} onChange={(e) => setOnlyAdjusted(e.target.checked)} /> <Tr>Solo ajustados</Tr></label>
        </div>
      </div>
      <p className="px-4 pt-3 text-xs text-muted" aria-live="polite">
        {shown.length} {t(shown.length === 1 ? "pedido" : "pedidos")} · <span className="num">{formatCompactCurrency(total)}</span>
      </p>
      {shown.length === 0
        ? <p className="p-8 text-center text-sm text-muted"><Tr>No hay pedidos con esos filtros.</Tr></p>
        : <ul className="divide-y divide-line">{shown.map((r) => <Row key={`${r.doc_entry}/${r.source_month}`} row={r} months={months} />)}</ul>}
    </section>
  );
}
