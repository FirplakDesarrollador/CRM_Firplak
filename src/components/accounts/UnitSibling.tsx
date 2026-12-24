"use client";

import { useId, useRef } from "react";
import { ArrowRightLeft, GitBranchPlus } from "lucide-react";
import { ActionForm, ConfirmSubmit } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { useT } from "@/lib/i18n/client";
import { createUnitSibling, moveOpportunityToSibling } from "@/lib/records/unit-sibling-actions";

// CEFI factura a otra sucursal del mismo cliente. Desde la ficha de una cuenta se crea su sucursal en la otra
// unidad de negocio (nace como Prospecto, con los datos generales y los contactos que se elijan, compartidos).

type Unit = "CEFI" | "Firplak";

export function CreateSiblingButton({ accountId, unit, contacts }: {
  accountId: string;
  /** Unidad de la sucursal que se va a crear. */
  unit: Unit;
  contacts: { id: string; name: string; title: string | null }[];
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button type="button" className="btn" data-testid="crear-sucursal" onClick={() => ref.current?.showModal()}>
        <GitBranchPlus size={15} aria-hidden="true" /> {t(unit === "CEFI" ? "Crear sucursal CEFI" : "Crear sucursal Firplak")}
      </button>
      <dialog ref={ref} aria-labelledby={titleId}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-ink shadow-[var(--shadow-lg)]">
        <ActionForm action={createUnitSibling.bind(null, accountId)} className="space-y-4 p-5">
          <h2 id={titleId} className="text-lg font-medium">{t(unit === "CEFI" ? "Crear sucursal CEFI" : "Crear sucursal Firplak")}</h2>
          <p className="text-sm text-muted">
            {t(unit === "CEFI"
              ? "Se crea otra cuenta de este cliente en la unidad de negocio CEFI, como Prospecto, con sus datos generales (NIT, direcciones, canal). No pasan actividades, oportunidades, cotizaciones ni pedidos."
              : "Se crea otra cuenta de este cliente en la unidad de negocio Firplak, como Prospecto, con sus datos generales (NIT, direcciones, canal). No pasan actividades, oportunidades, cotizaciones ni pedidos.")}
          </p>
          {contacts.length > 0 && (
            <fieldset className="space-y-1">
              <legend className="label">{t("Contactos que también atienden esta sucursal")}</legend>
              <p className="help">{t("Se comparten: el contacto sigue siendo uno solo y aparece en las dos cuentas.")}</p>
              <div className="max-h-56 space-y-1 overflow-y-auto pt-1">
                {contacts.map((c) => (
                  <label key={c.id} className="casilla-toque">
                    <input type="checkbox" name="contacts" value={c.id} /> <span>{c.name}{c.title ? <span className="text-muted"> · {c.title}</span> : null}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="flex basis-full justify-end gap-2">
            <button type="button" className="btn" onClick={() => ref.current?.close()}>{t("Volver")}</button>
            <SubmitButton className="btn btn-primary" pendingText={t("Creando…")}>{t("Crear sucursal")}</SubmitButton>
          </div>
        </ActionForm>
      </dialog>
    </>
  );
}

export function MoveToSiblingButton({ opportunityId, unit, siblingName }: { opportunityId: string; unit: Unit; siblingName: string }) {
  const t = useT();
  return (
    <ActionForm action={moveOpportunityToSibling.bind(null, opportunityId)} className="flex flex-col items-start gap-1">
      <ConfirmSubmit className="btn" confirmLabel={t(unit === "CEFI" ? "Pasar a CEFI" : "Pasar a Firplak")}
        message={t(unit === "CEFI" ? "¿Pasar esta oportunidad a la sucursal CEFI?" : "¿Pasar esta oportunidad a la sucursal Firplak?")}
        body={`${t("La oportunidad y sus cotizaciones quedan en la cuenta")} «${siblingName}» (${unit}). ${t("Las actividades ya registradas siguen en la oportunidad.")}`}>
        <ArrowRightLeft size={15} aria-hidden="true" /> {t(unit === "CEFI" ? "Pasar a sucursal CEFI" : "Pasar a sucursal Firplak")}
      </ConfirmSubmit>
    </ActionForm>
  );
}
