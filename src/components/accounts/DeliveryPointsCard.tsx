import { MapPin, Plus, Trash2 } from "lucide-react";
import { POINT_TYPES } from "@/lib/objects/picklists";
import { formatDate, plural } from "@/lib/format";
import { ActionForm, ConfirmSubmit } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Tr } from "@/components/ui/Tr";
import { createClient } from "@/lib/supabase/server";
import { getGeo } from "@/lib/records/data";
import { getLocale, getT } from "@/lib/i18n/server";
import { addDeliveryPoint, removeDeliveryPoint, updateDeliveryPoint } from "@/lib/delivery-points/actions";
import type { T } from "@/lib/i18n";

type Point = { id: string; name: string; address: string; city: string; department: string | null; contact_id: string | null; sap_code: string | null; is_default: boolean; point_type: string };
type Contact = { id: string; full_name: string | null };

function Fields({ idPrefix, point, contacts, departments, t }: { idPrefix: string; point?: Point; contacts: Contact[]; departments: string[]; t: T }) {
  return (
    <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      <div>
        <label className="label" htmlFor={`${idPrefix}-name`}>{t("Tienda, sala o CEDI")}</label>
        <input id={`${idPrefix}-name`} name="name" className="input" required maxLength={120} defaultValue={point?.name ?? ""} placeholder={t("P. ej. Sala Norte")} />
      </div>
      <div>
        <label className="label" htmlFor={`${idPrefix}-type`}>{t("Tipo de punto")}</label>
        <select id={`${idPrefix}-type`} name="point_type" className="select" defaultValue={point?.point_type ?? POINT_TYPES[0]}>
          {POINT_TYPES.map((type) => <option key={type} value={type}>{t(type)}</option>)}
        </select>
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
        <label className="label" htmlFor={`${idPrefix}-department`}>{t("Departamento")}</label>
        <select id={`${idPrefix}-department`} name="department" className="select" defaultValue={point?.department ?? ""} data-testid="punto-departamento">
          <option value="">{t("— Según la ciudad —")}</option>
          {departments.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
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
 * Tiendas y puntos de entrega de la cuenta: un distribuidor puede tener varias tiendas o salas, o un CEDI. La
 * cotización o el pedido elige a cuál va la entrega, y la visita dice a cuál se fue; aquí se ve cuándo fue la última
 * visita a cada uno.
 */
export async function DeliveryPointsCard({ accountId, canEdit }: { accountId: string; canEdit: boolean }) {
  const [supabase, t, locale, geo] = await Promise.all([createClient(), getT(), getLocale(), getGeo()]);
  const departments = Object.keys(geo.departments);
  const [{ data: points }, { data: contacts }, { data: visited }] = await Promise.all([
    supabase.from("account_delivery_points").select("id, name, address, city, department, contact_id, sap_code, is_default, point_type")
      .eq("account_id", accountId).eq("is_active", true).order("is_default", { ascending: false }).order("name"),
    supabase.from("contacts").select("id, full_name").eq("account_id", accountId).order("full_name"),
    supabase.rpc("account_point_visits", { p_account: accountId }),
  ]);
  const visits = new Map((visited ?? []).map((v) => [v.point_id, v]));
  const visitLine = (id: string) => {
    const v = visits.get(id);
    return v ? `${t("Última visita")}: ${formatDate(v.last_visit, locale)} · ${v.visits} ${t(plural(v.visits, "visita", "visitas"))}` : t("Sin visitas registradas");
  };
  const list = (points ?? []) as Point[];
  const people = (contacts ?? []) as Contact[];
  const contactName = (id: string | null) => people.find((c) => c.id === id)?.full_name ?? null;
  return (
    <section className="card overflow-hidden" aria-label={t("Tiendas y puntos de entrega")}>
      <div className="card-header">
        <h2 className="card-title"><MapPin size={16} /> {t("Tiendas y puntos de entrega")} <span className="badge">{list.length}</span></h2>
      </div>
      <ul className="divide-y divide-[var(--border)]">
        {list.map((p) => (
          <li key={p.id} className="flex flex-wrap items-end gap-x-3 gap-y-2 px-4 py-3" data-testid="punto-entrega">
            <div className={canEdit ? "basis-full" : "min-w-40 flex-1"}>
              <p className="font-medium">{p.name} <span className="badge ml-1">{t(p.point_type)}</span> {p.is_default && <span className="badge badge-brand ml-1">{t("Predeterminado")}</span>}</p>
              <p className="text-xs text-muted">
                {p.address}, {p.city}{p.department && p.department !== p.city ? `, ${p.department}` : ""}{contactName(p.contact_id) ? ` · ${t("Recibe")}: ${contactName(p.contact_id)}` : ""}{p.sap_code ? ` · SAP ${p.sap_code}` : ""}
              </p>
              <p className="text-xs text-muted" data-testid="punto-visitas">{visitLine(p.id)}</p>
            </div>
            {canEdit && (
              <>
                <ActionForm action={updateDeliveryPoint.bind(null, accountId, p.id)} className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
                  <Fields idPrefix={`dp-${p.id}`} point={p} contacts={people} departments={departments} t={t} />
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
            <Tr>Esta cuenta aún no tiene puntos de entrega: las cotizaciones y los pedidos usan la dirección de la cuenta, y las visitas no piden tienda.</Tr>
          </li>
        )}
      </ul>
      {canEdit && (
        <details className="border-t border-line bg-surface-2 px-4 py-3" open={list.length === 0}>
          <summary className="btn btn-sm w-fit cursor-pointer list-none"><Plus size={14} /> <Tr>Agregar punto de entrega</Tr></summary>
          <ActionForm action={addDeliveryPoint.bind(null, accountId)} resetOnSuccess className="mt-3 flex flex-wrap items-end gap-2">
            <Fields idPrefix="dp-new" contacts={people} departments={departments} t={t} />
            <SubmitButton className="btn btn-sm btn-primary mb-1" pendingText="Agregando…"><Tr>Agregar</Tr></SubmitButton>
          </ActionForm>
        </details>
      )}
      <p className="border-t border-line px-4 py-2.5 text-xs text-muted">
        <Tr>Al cotizar o hacer un pedido se elige a cuál punto va la entrega; el predeterminado se propone solo. En el Canal Distribución, cada visita a esta cuenta dice a cuál punto fue. Quitar un punto no cambia los documentos que ya lo usaron; sus visitas quedan sin punto.</Tr>
      </p>
    </section>
  );
}
