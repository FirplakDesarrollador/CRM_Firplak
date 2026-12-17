import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { ObjectIcon } from "@/components/ui/icons";
import { can, canSystem } from "@/lib/permissions";
import type { CurrentUser } from "@/lib/session";
import type { ObjectKey } from "@/lib/objects";
import { recordTitle } from "@/lib/objects";
import { getClientPriceBooks, getGeo, getObjectDef, getPipelines, getRecord, getRecordAccess, getUsers } from "@/lib/records/data";
import { editableFields } from "@/lib/records/form";
import { saveRecord } from "@/lib/records/actions";
import { makeT } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { BarInfo } from "@/components/shell/InnerBar";
import { RecordForm } from "./RecordForm";

export async function RecordFormPage({
  object,
  user,
  id,
  defaults,
  returnTo,
  extra,
}: {
  object: ObjectKey;
  user: CurrentUser;
  id?: string;
  defaults?: Record<string, unknown>;
  returnTo?: string;
  /** Contenido propio dentro del formulario, antes de sus secciones (p. ej. la selección de productos al cotizar). */
  extra?: React.ReactNode;
}) {
  const [def, users, pipelines, locale] = await Promise.all([getObjectDef(object), getUsers(), getPipelines(), getLocale()]);
  const t = makeT(locale);
  const geo = def.fields.some((f) => f.geoRole) ? await getGeo() : undefined;
  const choices = def.fields.some((f) => f.choices === "clientPriceBooks") ? { clientPriceBooks: await getClientPriceBooks() } : undefined;
  let record: Record<string, unknown> | null = null;

  if (id) {
    record = await getRecord(def, id);
    if (!record) notFound();
    const { canEdit } = await getRecordAccess(object, (record.owner_id as string) ?? null, id);
    if (!canEdit) redirect(`${def.path}/${id}`);
  } else {
    if (!can(user.access, def.permission, "create")) redirect(def.path);
    record = defaults ?? null;
  }

  // Sin el permiso de manejar clientes, la cuenta no se puede pasar a Cliente ni cambiar su Código SAP desde el
  // formulario: no ofrece «Cliente» (salvo que ya lo sea, y entonces no deja cambiarlo) y no muestra el código.
  const limited = object === "accounts" && !canSystem(user.access, "manage_customers");
  const isCustomer = record?.account_type === "Cliente";
  const formFields = editableFields(def).filter((f) => id || !f.createHidden)
    .filter((f) => !(limited && f.name === "sap_card_code"))
    .map((f) => (limited && f.name === "account_type"
      ? { ...f, options: isCustomer ? ["Cliente"] : (f.options ?? []).filter((o) => o !== "Cliente"),
        help: isCustomer ? f.help : "Para pasarla a Cliente, guárdala y usa «Solicitar creación como cliente» en la cuenta." }
      : f));
  const masculine = ["contacts", "leads", "products", "cases", "orders"].includes(object);
  const title = id
    ? `${t("Editar:")} ${recordTitle(def, record!)}`
    : locale === "en" ? `New ${def.label.toLowerCase()}` : `${masculine ? "Nuevo" : "Nueva"} ${def.label.toLowerCase()}`;
  const cancelHref = returnTo ?? (id ? `${def.path}/${id}` : def.path);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      {/* En el celular el título y «Volver» van en la barra superior. */}
      <BarInfo title={title} back={cancelHref} />
      <Link href={cancelHref} className="toque inline-flex items-center gap-1 text-sm font-semibold text-muted no-underline hover:text-ink max-md:hidden">
        <ChevronLeft size={16} /> {t("Volver")}
      </Link>
      <div className="flex items-center gap-3 max-md:sr-only">
        <ObjectIcon object={object} />
        <h1 className="text-xl font-medium">{title}</h1>
      </div>
      <RecordForm
        def={{ sections: def.sections, label: def.label, phoneForm: def.phoneForm }}
        fields={formFields}
        record={record}
        ctx={{ users, pipelines, geo, choices, isNew: !id }}
        action={saveRecord.bind(null, object, id ?? null)}
        cancelHref={cancelHref}
        returnTo={returnTo}
        extra={extra}
        importContact={!id && (object === "contacts" || object === "leads") ? { object, path: def.path } : undefined}
        owner={user.id}
        version={id ? String(record?.updated_at ?? "") : undefined}
      />
    </div>
  );
}
