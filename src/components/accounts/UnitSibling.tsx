"use client";

import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement | null>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [tall, setTall] = useState(false);
  const close = () => dialog.current?.close();

  // En el celular es una hoja desde abajo: el asa la sube a casi toda la pantalla, la vuelve a bajar o la cierra.
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    drag.current = { y: e.clientY, dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !dialog.current) return;
    drag.current.dy = e.clientY - drag.current.y;
    dialog.current.style.transform = drag.current.dy > 0 ? `translateY(${drag.current.dy}px)` : "";
  };
  const onUp = () => {
    const dy = drag.current?.dy ?? 0;
    drag.current = null;
    if (dialog.current) dialog.current.style.transform = "";
    if (dy < -30) setTall(true);
    else if (dy > 50 && tall) setTall(false);
    else if (dy > 90) close();
  };

  return (
    <>
      <button type="button" className="btn" data-testid="crear-sucursal"
        onClick={(e) => {
          // En el celular el botón vive en la hoja «Más»: se cierra para que esta no quede metida dentro de ella.
          const sheet = e.currentTarget.closest<HTMLElement>("[popover]");
          if (sheet?.matches(":popover-open")) sheet.hidePopover();
          setTall(false);
          setOpen(true);
        }}>
        <GitBranchPlus size={15} aria-hidden="true" /> {t(unit === "CEFI" ? "Crear sucursal CEFI" : "Crear sucursal Firplak")}
      </button>
      {open && createPortal(
        <dialog aria-labelledby={titleId} onClose={() => setOpen(false)}
          ref={(el) => {
            dialog.current = el;
            if (el && !el.open) el.showModal();
          }}
          className={`hoja-dialogo ${tall ? "hoja-alta" : ""} m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-ink shadow-[var(--shadow-lg)]`}>
          <div className="hoja-asa" role="button" tabIndex={0} aria-label={t(tall ? "Reducir" : "Ampliar")}
            onClick={() => setTall((v) => !v)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setTall((v) => !v); }}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
          <ActionForm action={createUnitSibling.bind(null, accountId)} className="hoja-dialogo-form">
            <div className="hoja-dialogo-cuerpo space-y-4">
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
                  <div className="hoja-dialogo-lista space-y-1 pt-1">
                    {contacts.map((c) => (
                      <label key={c.id} className="casilla-toque">
                        <input type="checkbox" name="contacts" value={c.id} /> <span>{c.name}{c.title ? <span className="text-muted"> · {c.title}</span> : null}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
            <div className="hoja-dialogo-pie">
              <button type="button" className="btn" onClick={close}>{t("Volver")}</button>
              <SubmitButton className="btn btn-primary" pendingText={t("Creando…")}>{t("Crear sucursal")}</SubmitButton>
            </div>
          </ActionForm>
        </dialog>,
        document.body,
      )}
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
