"use client";

import { useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { formatCurrency, formatDate, todayISO } from "@/lib/format";
import { useLocale, useT, useValueLabel } from "@/lib/i18n/client";
import type { OfflineAccount, OfflineOpportunity } from "@/lib/offline/types";
import { EmptyRow } from "./parts";
import { go } from "./route";

export function OpportunityList({ opportunities, accounts, showClient = true, empty }: {
  opportunities: OfflineOpportunity[];
  accounts: Map<string, OfflineAccount>;
  showClient?: boolean;
  empty: string;
}) {
  const t = useT();
  const label = useValueLabel();
  const locale = useLocale();
  const today = todayISO();
  // Sin señal no hay ficha de oportunidad: tocar la fila despliega su detalle; de ahí se registra una actividad
  // (la visita a la obra queda en la oportunidad, como en el CRM) o se va al cliente.
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="divide-y divide-[var(--border)]">
      {opportunities.length === 0 && <EmptyRow>{empty}</EmptyRow>}
      {opportunities.map((o) => {
        const account = o.account_id ? accounts.get(o.account_id) : undefined;
        const late = o.close_date !== null && o.close_date < today;
        return (
          <li key={o.id}>
           <button type="button" className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left active:bg-surface-2" aria-expanded={open === o.id} aria-controls={`op-${o.id}`}
             onClick={() => setOpen(open === o.id ? null : o.id)}>
            <div className="min-w-0">
              <p className="font-semibold">{o.name}</p>
              {showClient && account && <p className="mt-0.5 text-xs text-muted">{account.name}</p>}
              {o.next_step && open !== o.id && <p className="mt-1 line-clamp-2 text-xs text-muted">{t("Siguiente paso")}: {o.next_step}</p>}
            </div>
            <div className="flex flex-none flex-col items-end gap-1 text-right">
              {o.amount !== null && <span className="num font-semibold">{formatCurrency(o.amount, o.currency ?? "COP")}</span>}
              {o.stage && (
                <span className="badge">
                  <span className="h-2 w-2 flex-none rounded-full" style={{ background: o.stage_color ?? "var(--muted)" }} aria-hidden="true" />
                  {label(o.stage)}
                </span>
              )}
              {o.close_date && (
                <span className={`text-xs ${late ? "font-semibold text-danger" : "text-muted"}`}>{t("Cierre")}: {formatDate(o.close_date, locale)}</span>
              )}
            </div>
            <ChevronDown size={16} aria-hidden="true" className={`mt-1 flex-none text-muted transition-transform ${open === o.id ? "rotate-180" : ""}`} />
           </button>
           {open === o.id && (
             <div id={`op-${o.id}`} className="space-y-3 bg-surface-2 px-4 pb-4 pt-3 text-sm">
               <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                 <div><dt className="text-xs text-muted">{t("Probabilidad")}</dt><dd className="font-semibold">{o.probability ?? 0}%</dd></div>
                 <div><dt className="text-xs text-muted">{t("Cierre")}</dt><dd className="font-semibold">{o.close_date ? formatDate(o.close_date, locale) : "—"}</dd></div>
                 <div className="col-span-2"><dt className="text-xs text-muted">{t("Siguiente paso")}</dt><dd>{o.next_step || "—"}</dd></div>
               </dl>
               <button type="button" className="btn btn-primary w-full" onClick={() => go({ f: "actividad", e: null, o: o.id }, true)}>
                 <Plus size={15} aria-hidden="true" /> {t("Registrar actividad")}
               </button>
               {showClient && account && (
                 <button type="button" className="btn w-full" onClick={() => go({ v: "clientes", c: account.id }, true)}>{t("Ver cliente")}: {account.name}</button>
               )}
               <p className="text-xs text-muted">{t("La ficha completa de la oportunidad se abre con conexión.")}</p>
             </div>
           )}
          </li>
        );
      })}
    </ul>
  );
}

export function OfflineOpportunities({ opportunities, accounts }: { opportunities: OfflineOpportunity[]; accounts: Map<string, OfflineAccount> }) {
  const t = useT();
  return (
    <section className="card">
      <OpportunityList opportunities={opportunities} accounts={accounts} empty={t("No tienes oportunidades abiertas.")} />
    </section>
  );
}
