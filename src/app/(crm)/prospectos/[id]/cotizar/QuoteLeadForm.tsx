"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Building2 } from "lucide-react";
import { quoteLead } from "@/lib/records/phase2-actions";
import { LookupInput } from "@/components/records/LookupInput";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Alert } from "@/components/ui/Alert";
import { Tr } from "@/components/ui/Tr";

type Props = {
  leadId: string;
  company: string;
  contactName: string;
  /** Viene de la selección de productos: la cotización los recibe al guardarse. */
  seleccion: boolean;
  matches: { id: string; name: string; city: string | null }[];
};

export function QuoteLeadForm(props: Props) {
  const [state, action] = useActionState(quoteLead.bind(null, props.leadId), {});
  const [mode, setMode] = useState<"new" | "existing">(props.matches.length ? "existing" : "new");

  return (
    <form action={action} className="space-y-4" data-testid="cotizar-prospecto">
      {state.message && <Alert tone="error">{state.message}</Alert>}
      {props.seleccion && <input type="hidden" name="seleccion" value="1" />}

      <section className="glass p-5">
        <h2 className="card-title"><Building2 size={17} /> <Tr>Cuenta de la cotización</Tr></h2>
        <p className="mt-2 text-sm text-ink-2">
          <Tr>Una cotización va siempre a una cuenta. Al continuar, el prospecto pasa a ser una cuenta de tipo Prospecto con su contacto</Tr>{" "}
          <strong className="font-medium">{props.contactName}</strong>
          <Tr>, y se abre la cotización con los dos ya puestos.</Tr>
        </p>
        <p className="mt-2 text-sm text-muted"><Tr>No se crea un cliente: cuando vaya a comprar, se solicita su creación como cliente desde la cuenta.</Tr></p>

        <div className="mt-4 flex flex-wrap gap-4 text-sm">
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="account_mode" value="new" checked={mode === "new"} onChange={() => setMode("new")} /> <Tr>Crear cuenta nueva</Tr></label>
          <label className="flex min-h-11 items-center gap-2"><input type="radio" name="account_mode" value="existing" checked={mode === "existing"} onChange={() => setMode("existing")} /> <Tr>Usar una cuenta existente</Tr></label>
        </div>
        {mode === "new" ? (
          <div className="mt-2">
            <label className="label" htmlFor="account_name"><Tr>Nombre de la cuenta</Tr></label>
            <input id="account_name" name="account_name" className="input" defaultValue={props.company} />
          </div>
        ) : (
          <div className="mt-2 space-y-2">
            {props.matches.length > 0 && (
              <p className="text-xs text-muted" data-testid="cotizar-coincidencias">
                <Tr>Ya hay cuentas con un nombre parecido:</Tr> {props.matches.map((m) => (m.city ? `${m.name} (${m.city})` : m.name)).join(", ")}
              </p>
            )}
            <LookupInput name="account_id" object="accounts" invalid={Boolean(state.errors?.account_id)}
              initial={props.matches[0] ? { id: props.matches[0].id, label: props.matches[0].name } : null} />
            {state.errors?.account_id && <p className="error-text">{state.errors.account_id}</p>}
          </div>
        )}
      </section>

      <div className="flex justify-end gap-2">
        <Link href={`/prospectos/${props.leadId}`} className="btn"><Tr>Cancelar</Tr></Link>
        <SubmitButton pendingText="Preparando la cotización…"><Tr>Continuar a la cotización</Tr></SubmitButton>
      </div>
    </form>
  );
}
