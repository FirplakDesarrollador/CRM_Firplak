"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef, useState } from "react";
import type { FieldDef, ObjectDef } from "@/lib/objects";
import type { FormState } from "@/lib/records/form";
import { Alert } from "@/components/ui/Alert";
import { Fmt } from "@/components/ui/Fmt";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { SlowSaveNote } from "@/components/shell/SaveFeedback";
import { hasPrevious } from "@/components/shell/navStack";
import { FieldInput, type FieldInputContext, type FieldLinks } from "./FieldInput";
import { useFormDraft } from "./useFormDraft";
import { ContactImport } from "./ContactImport";
import { ChevronDown } from "lucide-react";
import { useT } from "@/lib/i18n/client";

type Props = {
  def: Pick<ObjectDef, "sections" | "label" | "phoneForm">;
  fields: FieldDef[];
  record: Record<string, unknown> | null;
  ctx: FieldInputContext;
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  cancelHref: string;
  returnTo?: string;
  /** Usuario que llena el formulario: dueño del borrador que se guarda en el dispositivo. */
  owner: string;
  /** Versión del registro que se edita (`updated_at`); sin ella, registro nuevo. */
  version?: string;
  /** Contenido propio dentro del formulario, antes de sus secciones. */
  extra?: React.ReactNode;
  /** «Importar contacto» desde la agenda del teléfono (contacto o prospecto nuevo, solo en el celular). */
  importContact?: { object: "contacts" | "leads"; path: string };
};

type Relation = { id?: string; name?: string; full_name?: string };

const currencyOf = (market: string | null | undefined) => (market === "Internacional" ? "USD" : "COP");

export function RecordForm({ def, fields, record, ctx, action, cancelHref, returnTo, owner, version, extra, importContact }: Props) {
  const t = useT();
  const formRef = useRef<HTMLFormElement>(null);
  // Lo escrito se guarda como borrador en el dispositivo; los campos que se toman de la cuenta se guardan vacíos
  // para que al recuperarlo se vuelvan a leer de la cuenta.
  const { state, formAction, values, draft, offer, restore, discard, close, version: mount } = useFormDraft({
    formRef,
    owner,
    names: fields.map((f) => f.name),
    always: fields.filter((f) => f.derived).map((f) => f.name),
    base: version,
    action,
  });
  // El resultado de guardar sale arriba y el botón está abajo: se lleva a la vista para que no pase inadvertido.
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!state.message) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    noticeRef.current?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  }, [state]);
  // Cuenta elegida en el borrador (`undefined`: el borrador no la cambió).
  const draftAccount = draft?.lookups?.account_id;
  // Moneda del registro según el Mercado de la cuenta elegida: decide si se pide el valor en pesos o en USD.
  const [pickedCurrency, setPickedCurrency] = useState<string | null>(null);
  // Un registro con Mercado propio (la cuenta) se rige por él; los demás, por el de su cuenta.
  const ownMarket = fields.some((f) => f.name === "market");
  const currency = pickedCurrency ?? (draftAccount !== undefined ? currencyOf(draftAccount?.market)
    : String(record?.currency ?? (ownMarket ? currencyOf(String(values?.market ?? record?.market ?? "")) : "COP")));
  // Canal de la cuenta elegida: decide los campos propios de un canal (segmento de obra y tipo, en Constructores).
  const [pickedChannel, setPickedChannel] = useState<{ value: string | null } | null>(null);
  // Cuenta recién elegida: un campo que aparece por ella (p. ej. el Incoterm, solo en dólares) nace después de la
  // elección y necesita saber de cuál cuenta tomar su valor propuesto.
  const [pickedAccount, setPickedAccount] = useState<string | null>(null);
  const channel = pickedChannel ? pickedChannel.value
    : draftAccount !== undefined ? draftAccount?.channel ?? null
      : (record?.account as { industry?: string | null } | null | undefined)?.industry ?? null;
  useEffect(() => {
    const form = formRef.current;
    if (!form || !fields.some((f) => f.formCurrency || f.formChannel)) return;
    const onSelect = (e: Event) => {
      const { name, item } = (e as CustomEvent<{ name: string; item: { id?: string; market?: string | null; channel?: string | null } | null }>).detail;
      if (name !== "account_id") return;
      setPickedAccount(item?.id ?? "");
      setPickedCurrency(currencyOf(item?.market));
      setPickedChannel({ value: item?.channel ?? null });
    };
    // En la cuenta no hay otra cuenta que elegir: manda su propio Mercado.
    const onMarket = (e: Event) => {
      const el = e.target as HTMLSelectElement | null;
      if (ownMarket && el?.name === "market") setPickedCurrency(currencyOf(el.value));
    };
    form.addEventListener("lookup:select", onSelect);
    form.addEventListener("change", onMarket);
    return () => {
      form.removeEventListener("lookup:select", onSelect);
      form.removeEventListener("change", onMarket);
    };
  }, [fields, ownMarket]);
  // Casillas que muestran otros campos (`formWhen`): su estado en pantalla; sin tocarlas, vale el guardado.
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const form = formRef.current;
    const names = new Set(fields.flatMap((f) => (f.formWhen ? [f.formWhen] : [])));
    if (!form || !names.size) return;
    const onFlag = (e: Event) => {
      const el = e.target as HTMLInputElement | null;
      if (el?.type === "checkbox" && names.has(el.name)) setFlags((prev) => ({ ...prev, [el.name]: el.checked }));
    };
    form.addEventListener("change", onFlag);
    return () => form.removeEventListener("change", onFlag);
  }, [fields]);
  // Listas que esconden otros campos (`formHiddenFor`): lo elegido en pantalla; sin tocarlas, vale lo guardado.
  const [picks, setPicks] = useState<Record<string, string>>({});
  useEffect(() => {
    const form = formRef.current;
    const names = new Set(fields.flatMap((f) => (f.formHiddenFor ? [f.formHiddenFor.field] : [])));
    if (!form || !names.size) return;
    const onPick = (e: Event) => {
      const el = e.target as HTMLSelectElement | null;
      if (el?.tagName === "SELECT" && names.has(el.name)) setPicks((prev) => ({ ...prev, [el.name]: el.value }));
    };
    form.addEventListener("change", onPick);
    return () => form.removeEventListener("change", onPick);
  }, [fields]);
  const custom = (record?.custom_fields ?? {}) as Record<string, unknown>;
  // Valor actual de un campo (el devuelto tras un error de validación, o el del borrador, manda sobre el guardado).
  const currentValue = (name: string) => {
    const v = values?.[name] ?? (name.startsWith("cf.") ? custom[name.slice(3)] : record?.[name]);
    return v === null || v === undefined ? "" : String(v);
  };
  const dependencyOf = (field: FieldDef) => {
    if (!field.dependsOn?.length) return undefined;
    // Solo cuentan las listas que están en el formulario.
    // En el orden del formulario, para que el aviso nombre las listas como aparecen en pantalla.
    const controllers = field.dependsOn.flatMap((d) => {
      const at = fields.findIndex((f) => f.name === d.field);
      return at >= 0 ? [{ at, name: d.field, label: fields[at].label, value: currentValue(d.field) }] : [];
    }).sort((a, b) => a.at - b.at).map(({ name, label, value }) => ({ name, label, value }));
    return controllers.length ? { controllers } : undefined;
  };

  // Valores de otros campos que un campo necesita: la cuenta elegida, su casilla manual, el canal de la cuenta.
  const linksOf = (field: FieldDef): FieldLinks | undefined => {
    if (field.derived) {
      return { source: currentValue(field.derived.from), manual: field.manualFlag ? ["true", "on"].includes(currentValue(field.manualFlag)) : false };
    }
    if (field.lookupFilter) return { source: currentValue(field.lookupFilter) };
    if (field.accountDefault || field.accountPicker) return { source: pickedAccount ?? currentValue("account_id") };
    if (field.type === "stage") {
      if (draftAccount !== undefined) return { channel: draftAccount?.channel ?? null, market: draftAccount?.market ?? null };
      const account = record?.account as { industry?: string | null; market?: string | null } | null | undefined;
      return { channel: account?.industry ?? null, market: account?.market ?? null };
    }
    return undefined;
  };

  // Registro relacionado que muestra un campo: el del borrador, si el borrador lo cambió.
  const relationOf = (field: FieldDef): Relation | null => {
    const saved = field.relation ? ((record?.[field.relation] as Relation | null | undefined) ?? null) : null;
    const id = draft?.values[field.name];
    if (id === undefined) return saved;
    if (!id) return null;
    const picked = draft?.lookups?.[field.name];
    if (picked?.id === id) return { id, name: picked.label };
    return saved?.id === id ? saved : null;
  };

  // Celular: «Lo esencial» abierto y el resto plegado por partes (`.form-partes` en globals.css). Cada campo sigue en
  // su sección (así queda en computador); en el celular las secciones se deshacen y el orden lo da la parte.
  const phone = def.phoneForm;
  const parts: { key: string; label: string }[] = [];
  const partOf = new Map<string, string>();
  if (phone) {
    const essential = new Set(phone.essential);
    parts.push({ key: "esencial", label: "Lo esencial" });
    (phone.groups ?? []).forEach((g, i) => parts.push({ key: `g${i}`, label: g.label }));
    def.sections.forEach((s) => parts.push({ key: `s-${s.key}`, label: s.label }));
    for (const f of fields) {
      const group = (phone.groups ?? []).findIndex((g) => g.fields.includes(f.name));
      partOf.set(f.name, f.required || essential.has(f.name) ? "esencial" : group >= 0 ? `g${group}` : `s-${f.section ?? "info"}`);
    }
  }
  const [openParts, setOpenParts] = useState<Set<string>>(() => new Set());
  // Una parte con un error de validación se muestra abierta aunque esté plegada.
  const hasError = (key: string) => Object.keys(state.errors ?? {}).some((name) => partOf.get(name) === key);
  const isOpen = (key: string) => key === "esencial" || openParts.has(key) || hasError(key);
  const togglePart = (key: string) => setOpenParts((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const visible = (f: FieldDef) => (!f.formCurrency || f.formCurrency === currency) && (!f.formChannel || f.formChannel === channel)
    && (!f.formWhen || (flags[f.formWhen] ?? ["true", "on"].includes(currentValue(f.formWhen))))
    && !(f.formHiddenFor && f.formHiddenFor.values.includes(picks[f.formHiddenFor.field] ?? currentValue(f.formHiddenFor.field)));
  const filled = (f: FieldDef) => !["", "false"].includes(currentValue(f.name));

  const drop = () => {
    setPickedChannel(null);
    setPickedCurrency(null);
    setPickedAccount(null);
    setFlags({});
    discard();
  };
  const recover = () => {
    setPickedChannel(null);
    setPickedCurrency(null);
    setPickedAccount(null);
    setFlags({});
    restore();
  };

  return (
    <form ref={formRef} action={formAction} className="space-y-5" noValidate>
      {returnTo && <input type="hidden" name="_return" value={returnTo} />}
      {offer && (
        <Alert tone="info">
          <p>{t("Hay un borrador de este registro guardado en este dispositivo, pero el registro cambió después.")} (<Fmt datetime={new Date(offer.at).toISOString()} />)</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn btn-sm" onClick={recover}>{t("Recuperar borrador")}</button>
            <button type="button" className="btn btn-sm" onClick={drop}>{t("Descartar borrador")}</button>
          </div>
        </Alert>
      )}
      {draft && !state.message && (
        <Alert tone="info">
          <p>{t("Recuperamos lo que estabas escribiendo y no alcanzaste a guardar.")} (<Fmt datetime={new Date(draft.at).toISOString()} />)</p>
          <button type="button" className="btn btn-sm mt-2" onClick={drop}>{t("Descartar borrador")}</button>
        </Alert>
      )}
      {(state.duplicates?.length || state.message) && (
        <div ref={noticeRef}>
          {state.duplicates?.length ? (
            <Alert tone="warning">
              <p>{t(state.message ?? "")}</p>
              <ul className="mt-1 list-disc pl-5">
                {state.duplicates.map((d) => (
                  <li key={d.id}>
                    {d.href ? <Link href={d.href} target="_blank" className="link">{d.label}</Link> : <span className="font-medium">{d.label}</span>}
                    {/* Lo que no puede abrir: solo que existe y quién lo atiende. */}
                    {!d.href && <span> — {t("ya existe y está a cargo de")} {d.owner ?? t("otra persona")}</span>}
                  </li>
                ))}
              </ul>
              <button type="submit" name="_ignore_duplicates" value="1" className="btn btn-sm mt-2">{t("Guardar de todas formas")}</button>
            </Alert>
          ) : <Alert tone={state.offline ? "warning" : "error"}>{t(state.message ?? "")}</Alert>}
        </div>
      )}
      {extra}
      {importContact && <ContactImport object={importContact.object} path={importContact.path} />}
      {/* Al recuperar o descartar un borrador los campos se montan de nuevo con sus valores iniciales. */}
      <Fragment key={mount}>
      <div className={phone ? "form-partes" : "contents"}>
      {parts.map((part, i) => {
        const partFields = fields.filter((f) => partOf.get(f.name) === part.key && visible(f));
        if (!partFields.length) return null;
        const open = isOpen(part.key);
        const count = ctx.isNew ? `${partFields.length} ${t(partFields.length === 1 ? "campo" : "campos")}`
          : `${partFields.filter(filled).length} ${t("de")} ${partFields.length} ${t("con datos")}`;
        return (
          <Fragment key={part.key}>
            {part.key === "esencial" ? (
              <p className="form-parte-cab" style={{ order: i * 10 }}>{t(part.label)}</p>
            ) : (
              <button type="button" className="form-parte-cab" style={{ order: i * 10 }} aria-expanded={open} data-cerrada={open ? undefined : ""}
                onClick={() => togglePart(part.key)}>
                <span>{t(part.label)}</span><small>{count}</small><ChevronDown size={18} aria-hidden="true" />
              </button>
            )}
            {open && <span className="form-parte-pie" style={{ order: i * 10 + 2 }} aria-hidden="true" />}
          </Fragment>
        );
      })}
      {def.sections.map((section) => {
        const sectionFields = fields.filter((f) => (f.section ?? "info") === section.key && visible(f));
        if (!sectionFields.length) return null;
        return (
          <section key={section.key} className="card">
            <div className="card-header"><h2 className="card-title">{section.label}</h2></div>
            <div className="grid gap-x-5 gap-y-4 p-4 sm:grid-cols-2">
              {sectionFields.map((field) => (
                <div key={field.name} className={field.wide ? "sm:col-span-2" : undefined}
                  {...(phone ? { "data-parte": partOf.get(field.name), "data-cerrada": isOpen(partOf.get(field.name)!) ? undefined : "",
                    style: { order: parts.findIndex((x) => x.key === partOf.get(field.name)) * 10 + 1 } } : {})}>
                  <FieldInput
                    field={field}
                    ctx={ctx}
                    value={field.custom ? custom[field.name.slice(3)] : record?.[field.name]}
                    relation={relationOf(field)}
                    error={state.errors?.[field.name]}
                    echo={values?.[field.name]}
                    dependency={dependencyOf(field)}
                    links={linksOf(field)}
                    place={field.geo ? {
                      country: currentValue(field.geo.country) || (ctx.isNew && !values ? "Colombia" : ""),
                      state: currentValue(field.geo.state),
                    } : undefined}
                  />
                </div>
              ))}
            </div>
          </section>
        );
      })}
      </div>
      </Fragment>
      {/* En el celular, mientras el formulario está abierto se oculta la barra de pestañas y esta queda sola abajo
          (regla `.form-barra` en globals.css). Desde md vuelve al borde. */}
      <div className="form-barra sticky flex justify-end gap-2 rounded-lg border border-line bg-bg/95 px-4 py-3 backdrop-blur max-md:flex-wrap max-md:[&>button]:flex-1">
        <SlowSaveNote />
        {/* Cancelar deshace el paso de abrir el formulario (vuelve a donde se estaba), en vez de apilar otra pantalla:
            así el gesto de volver no regresa a un formulario ya cancelado. */}
        <Link href={cancelHref} replace className="btn" onClick={(e) => {
          close();
          if (!hasPrevious()) return;
          e.preventDefault();
          window.history.back();
        }}>{t("Cancelar")}</Link>
        <SubmitButton pendingText={t("Guardando…")}>{t("Guardar")} {def.label.toLowerCase()}</SubmitButton>
      </div>
    </form>
  );
}
