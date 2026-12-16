"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Building2, Target, UserRound } from "lucide-react";
import { convertLead } from "@/lib/records/phase2-actions";
import { LookupInput } from "@/components/records/LookupInput";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Alert } from "@/components/ui/Alert";

import { Tr } from "@/components/ui/Tr";
import { useValueLabel } from "@/lib/i18n/client";
import { AmountInput } from "@/components/ui/AmountInput";
type Props = {
  leadId: string;
  company: string;
  contactName: string;
  ownerId: string;
  matches: { id: string; name: string; city: string | null }[];
  pipelines: { id: string; name: string; stages: { id: string; name: string }[] }[];
  defaultStage: string;
  defaultClose: string;
  /** El prospecto es del mercado Internacional: su cuenta nueva y su oportunidad nacen en USD. */
  international: boolean;
  users: { id: string; name: string }[];
};

export function ConvertForm(props: Props) {
  const [state, action] = useActionState(convertLead.bind(null, props.leadId), {});
  const valueLabel = useValueLabel();
  const [mode, setMode] = useState<"new" | "existing">(props.matches.length ? "existing" : "new");
  const [createOpp, setCreateOpp] = useState(true);

  return (
    <form action={action} className="space-y-4">
      {state.message && <Alert tone="error">{state.message}</Alert>}

      <section className="glass p-5">
        <h2 className="card-title"><Building2 size={17} /> <Tr>Cuenta</Tr></h2>
        <div className="mt-3 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="radio" name="account_mode" value="new" checked={mode === "new"} onChange={() => setMode("new")} /> <Tr>Crear cuenta nueva</Tr></label>
          <label className="flex items-center gap-2"><input type="radio" name="account_mode" value="existing" checked={mode === "existing"} onChange={() => setMode("existing")} /> <Tr>Usar una cuenta existente</Tr></label>
        </div>
        {mode === "new" ? (
          <div className="mt-3">
            <label className="label" htmlFor="account_name"><Tr>Nombre de la cuenta</Tr></label>
            <input id="account_name" name="account_name" className="input" defaultValue={props.company} />
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            {props.matches.length > 0 && <p className="text-xs text-muted">Posibles coincidencias: {props.matches.map((m) => m.name).join(", ")}</p>}
            <LookupInput name="account_id" object="accounts" invalid={Boolean(state.errors?.account_id)}
              initial={props.matches[0] ? { id: props.matches[0].id, label: props.matches[0].name } : null} />
            {state.errors?.account_id && <p className="error-text">{state.errors.account_id}</p>}
          </div>
        )}
      </section>

      <section className="glass p-5">
        <h2 className="card-title"><UserRound size={17} /> <Tr>Contacto</Tr></h2>
        <p className="mt-2 text-sm text-ink-2"><Tr>Se creará el contacto</Tr> <strong className="font-medium">{props.contactName}</strong> <Tr>con los datos del prospecto, y se le pasarán sus actividades y campañas.</Tr></p>
      </section>

      <section className="glass p-5">
        <label className="card-title cursor-pointer">
          <input type="checkbox" name="create_opportunity" checked={createOpp} onChange={(e) => setCreateOpp(e.target.checked)} className="accent-[var(--brand)]" />
          <Target size={17} /> <Tr>Crear oportunidad</Tr>
        </label>
        {createOpp && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label" htmlFor="opportunity_name"><Tr>Nombre de la oportunidad</Tr></label>
              <input id="opportunity_name" name="opportunity_name" className="input" defaultValue={`${props.company} · Nueva oportunidad`} />
            </div>
            <div>
              <label className="label" htmlFor="stage_id"><Tr>Etapa</Tr></label>
              <select id="stage_id" name="stage_id" className="select" defaultValue={props.defaultStage}>
                {props.pipelines.map((p) => (
                  <optgroup key={p.id} label={valueLabel(p.name)}>{p.stages.map((s) => <option key={s.id} value={s.id}>{valueLabel(s.name)}</option>)}</optgroup>
                ))}
              </select>
              {state.errors?.stage_id && <p className="error-text">{state.errors.stage_id}</p>}
            </div>
            <div>
              {/* El valor va en la moneda de la cuenta destino: con cuenta nueva se sabe por el mercado del prospecto. */}
              <label className="label" htmlFor="amount" data-testid="convertir-valor-rotulo">
                {mode === "new" ? (props.international ? <Tr>Valor estimado (USD)</Tr> : <Tr>Valor estimado (COP)</Tr>) : <Tr>Valor estimado</Tr>}
              </label>
              <AmountInput id="amount" name="amount" className="input num" placeholder="0" />
              {mode === "existing" && <p className="mt-1 text-xs text-muted"><Tr>En USD si la cuenta es del mercado Internacional; en COP en los demás.</Tr></p>}
            </div>
            <div>
              <label className="label" htmlFor="close_date"><Tr>Fecha de cierre</Tr></label>
              <input id="close_date" name="close_date" type="date" className="input" defaultValue={props.defaultClose} />
            </div>
          </div>
        )}
      </section>

      <section className="glass p-5">
        <label className="label" htmlFor="owner_id"><Tr>Propietario de los registros</Tr></label>
        <select id="owner_id" name="owner_id" className="select" defaultValue={props.ownerId}>
          {props.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </section>

      <div className="flex justify-end gap-2">
        <Link href={`/prospectos/${props.leadId}`} className="btn"><Tr>Cancelar</Tr></Link>
        <SubmitButton pendingText="Convirtiendo…"><Tr>Convertir prospecto</Tr></SubmitButton>
      </div>
    </form>
  );
}
