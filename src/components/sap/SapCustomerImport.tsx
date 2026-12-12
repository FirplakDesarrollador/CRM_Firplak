"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { checkCustomerImport, importSapCustomers, type CustomerImportState, type SapCustomerRow } from "@/lib/sap/customer-actions";
import { SubmitButton } from "@/components/ui/SubmitButton";

/** Sigue la solicitud al agente cada tres segundos hasta que termine o pasen cinco minutos. */
function useImportResult(state: CustomerImportState) {
  const [done, setDone] = useState<{ id: string; state: CustomerImportState } | null>(null);
  const id = state.requestId;
  useEffect(() => {
    if (!id) return;
    let active = true;
    const started = Date.now();
    const tick = async () => {
      const next = await checkCustomerImport(id).catch(() => null);
      if (!active) return;
      if (next && !next.pending) return setDone({ id, state: next });
      if (Date.now() - started > 300_000) return setDone({ id, state: { message: "El agente de SAP no respondió. Revisa que su equipo esté encendido y dentro de la red de Firplak." } });
      timer = setTimeout(tick, 3000);
    };
    let timer = setTimeout(tick, 1500);
    return () => { active = false; clearTimeout(timer); };
  }, [id]);
  if (!id) return { state, waiting: false };
  return done?.id === id ? { state: done.state, waiting: false } : { state, waiting: true };
}

/** Lista de clientes de SAP que coinciden con la búsqueda: se marcan y el agente crea o completa sus cuentas. */
export function SapCustomerImport({ rows, truncated }: { rows: SapCustomerRow[]; truncated: boolean }) {
  const t = useT();
  const [raw, action] = useActionState<CustomerImportState, FormData>(importSapCustomers, {});
  const { state, waiting } = useImportResult(raw);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (code: string) => setPicked((prev) => { const next = new Set(prev); if (next.has(code)) next.delete(code); else next.add(code); return next; });
  const fresh = rows.filter((r) => !r.account_id);
  const allFresh = fresh.length > 0 && fresh.every((r) => picked.has(r.card_code));

  return (
    <form action={action} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="text-muted" data-testid="clientes-sap-resumen">
          {rows.length} {t(rows.length === 1 ? "cliente de SAP" : "clientes de SAP")}
          {truncated && <> · {t("hay más: afina la búsqueda para verlos")}</>}
          {" · "}{rows.length - fresh.length} {t("ya son cuenta")}
        </p>
        {fresh.length > 0 && (
          <button type="button" className="btn btn-sm" onClick={() => setPicked(allFresh ? new Set() : new Set(fresh.map((r) => r.card_code)))}>
            {t(allFresh ? "Quitar selección" : "Marcar los que no son cuenta")}
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th className="w-8"><span className="sr-only">{t("Elegir")}</span></th>
              <th>{t("Código SAP")}</th><th>{t("Cliente")}</th><th>{t("Canal")}</th><th>{t("Zona")}</th><th>{t("Centro de costos")}</th><th>{t("En el CRM")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.card_code} data-testid="cliente-sap">
                <td><input type="checkbox" name="code" value={r.card_code} checked={picked.has(r.card_code)} onChange={() => toggle(r.card_code)} className="accent-[var(--brand)]" aria-label={`${t("Importar")} ${r.card_code}`} /></td>
                <td className="num whitespace-nowrap">{r.card_code}</td>
                <td className="min-w-48">{r.name ?? "—"}</td>
                <td className="whitespace-nowrap">{r.channel ?? "—"}</td>
                <td className="whitespace-nowrap">{r.zone ?? "—"}</td>
                <td className="whitespace-nowrap">
                  {r.cost_center ?? "—"}
                  {r.cost_center?.toUpperCase().startsWith("GV-CEFI") && <span className="badge badge-accent ml-2">CEFI</span>}
                </td>
                <td className="whitespace-nowrap">
                  {r.account_id ? <Link href={`/cuentas/${r.account_id}`} className="link">{t("Ya es cuenta")}</Link> : <span className="text-muted">{t("Nueva")}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="with_contacts" className="accent-[var(--brand)]" /> {t("Traer también las personas de contacto de SAP")}
        </label>
        <SubmitButton className="btn btn-primary" disabled={!picked.size || waiting}>
          <Download size={16} /> {t("Importar")} {picked.size > 0 && <span className="num">({picked.size})</span>}
        </SubmitButton>
      </div>
      <p className="text-xs text-muted">
        {t("Una cuenta nueva nace como Cliente con los datos de SAP. En una que ya existe solo se llena lo que esté vacío; el centro de costos siempre es el de SAP.")}
      </p>
      {state.message && (
        <p role="status" className={`text-sm ${waiting ? "text-muted" : state.ok ? "text-success" : "text-danger"}`} data-testid="importacion-clientes-resultado">{t(state.message)}</p>
      )}
    </form>
  );
}
