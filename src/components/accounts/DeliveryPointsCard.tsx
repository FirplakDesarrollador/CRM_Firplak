import { MapPin, Plus, Trash2 } from "lucide-react";
import { ActionForm, ConfirmSubmit } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Tr } from "@/components/ui/Tr";
import { createClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { addDeliveryPoint, removeDeliveryPoint, updateDeliveryPoint } from "@/lib/delivery-points/actions";
import type { T } from "@/lib/i18n";

type Point = { id: string; name: string; address: string; city: string; contact_id: string | null; sap_code: string | null; is_default: boolean };
type Contact = { id: string; full_name: string | null };

function Fields({ idPrefix, point, contacts, t }: { idPrefix: string; point?: Point; contacts: Contact[]; t: T }) {
  return (
    <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      <div>
        <label className="label" htmlFor={`${idPrefix}-name`}>{t("Tienda, sala o CEDI")}</label>
        <input id={`${idPrefix}-name`} name="name" className="input" required maxLength={120} defaultValue={point?.name ?? ""} placeholder={t("P. ej. Sala Norte")} />
      </div>
      <div>
        <label className="label" htmlFor={`${idPrefix}-address`}>{t("Dirección")}</label>
        <input id={`${idPrefix}-address`} name="address" className="input" required maxLength={240} defaultValue={point?.address ?? ""} />
      </div>
      <div>
        <label className="label" htmlFor={`${idPrefix}-city`}>{t("Ciudad")}</label>
        <input id={`${idPrefix}-city`} name="city" className="input" required maxLength={120} defaultValue={point?.city ?? ""} />
      </div>
      <div>
        <label className="label" htmlFor={`${idPrefix}-contact`}>{t("Contacto que recibe")}</label>
        <select id={`${idPrefix}-contact`} name="contact_id" className="select" defaultValue={point?.contact_id ?? ""}>
          <option value="">{t("— Ninguno —")}</option>
          {contacts.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`${idPrefix}-sap`}>{t("Código del punto de venta en SAP")}</label>
        <input id={`${idPrefix}-sap`} name="sap_code" className="input" maxLength={40} defaultValue={point?.sap_code ?? ""} placeholder={t("Opcional")} />
      </div>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input type="checkbox" name="is_default" defaultChecked={point?.is_default ?? false} /> {t("Predeterminado")}
      </label>
    </div>
  );
}

/**
 * Puntos de entrega de la cuenta: un distribuidor puede recibir en varias tiendas o salas, o en su CEDI. La cotización
 * o el pedido elige a cuál va, y de ahí salen la dirección, la ciudad y quién recibe.
 */
export async function DeliveryPointsCard({ accountId, canEdit }: { accountId: string; canEdit: boolean }) {
  const [supabase, t] = await Promise.all([createClient(), getT()]);
  const [{ data: points }, { data: contacts }] = await Promise.all([
    supabase.from("account_delivery_points").select("id, name, address, city, contact_id, sap_code, is_default")
      .eq("account_id", accountId).eq("is_active", true).order("is_default", { ascending: false }).order("name"),
    supabase.from("contacts").select("id, full_name").eq("account_id", accountId).order("full_name"),
  ]);
  const list = (points ?? []) as Point[];
  const people = (contacts ?? []) as Contact[];
  const contactName = (id: string | null) => people.find((c) => c.id === id)?.full_name ?? null;
  return (
    <section className="card overflow-hidden" aria-label={t("Puntos de entrega")}>
      <div className="card-header">
        <h2 className="card-title"><MapPin size={16} /> {t("Puntos de entrega")} <span className="badge">{list.length}</span></h2>
      </div>
      <ul className="divide-y divide-[var(--border)]">
        {list.map((p) => (
          <li key={p.id} className="flex flex-wrap items-end gap-x-3 gap-y-2 px-4 py-3" data-testid="punto-entrega">
            <div className={canEdit ? "basis-full" : "min-w-40 flex-1"}>
              <p className="font-medium">{p.name} {p.is_default && <span className="badge badge-brand ml-1">{t("Predeterminado")}</span>}</p>
              <p className="text-xs text-muted">
                {p.address}, {p.city}{contactName(p.contact_id) ? ` · ${t("Recibe")}: ${contactName(p.contact_id)}` : ""}{p.sap_code ? ` · SAP ${p.sap_code}` : ""}
              </p>
            </div>
            {canEdit && (
              <>
                <ActionForm action={updateDeliveryPoint.bind(null, accountId, p.id)} className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
                  <Fields idPrefix={`dp-${p.id}`} point={p} contacts={people} t={t} />
                  <SubmitButton className="btn btn-sm mb-1" pendingText="…"><Tr>Guardar</Tr></SubmitButton>
                </ActionForm>
                <ActionForm action={removeDeliveryPoint.bind(null, accountId, p.id)} className="mb-1 flex flex-col items-end">
                  <ConfirmSubmit message={`${t("¿Quitar el punto de entrega")} ${p.name}?`} confirmLabel="Quitar" aria-label={`${t("Quitar")} ${p.name}`}>
                    <Trash2 size={14} /><span className="sr-only"><Tr>Quitar</Tr></span>
                  </ConfirmSubmit>
                </ActionForm>
              </>
            )}
          </li>
        ))}
        {list.length === 0 && (
          <li className="px-4 py-4 text-sm text-muted">
            <Tr>Esta cuenta aún no tiene puntos de entrega: las cotizaciones y los pedidos usan la dirección de la cuenta.</Tr>
          </li>
        )}
      </ul>
      {canEdit && (
        <details className="border-t border-line bg-surface-2 px-4 py-3" open={list.length === 0}>
          <summary className="btn btn-sm w-fit cursor-pointer list-none"><Plus size={14} /> <Tr>Agregar punto de entrega</Tr></summary>
          <ActionForm action={addDeliveryPoint.bind(null, accountId)} resetOnSuccess className="mt-3 flex flex-wrap items-end gap-2">
            <Fields idPrefix="dp-new" contacts={people} t={t} />
            <SubmitButton className="btn btn-sm btn-primary mb-1" pendingText="Agregando…"><Tr>Agregar</Tr></SubmitButton>
          </ActionForm>
        </details>
      )}
      <p className="border-t border-line px-4 py-2.5 text-xs text-muted">
        <Tr>Al cotizar o hacer un pedido se elige a cuál punto va la entrega; el predeterminado se propone solo. Quitar un punto no cambia los documentos que ya lo usaron.</Tr>
      </p>
    </section>
  );
}
