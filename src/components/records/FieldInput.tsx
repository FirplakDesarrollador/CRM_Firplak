"use client";

import { useEffect, useRef, useState } from "react";
import type { FieldDef } from "@/lib/objects";
import type { PipelineWithStages, UserOption } from "@/lib/records/data";
import { LookupInput, type LookupOption } from "./LookupInput";
import { AmountInput } from "@/components/ui/AmountInput";
import { marketOf, pipelineFor } from "@/lib/records/pipelines";
import { useT } from "@/lib/i18n/client";
import { OTHER_PLACE } from "@/lib/objects/picklists";

import { Opt } from "@/components/ui/Opt";
export type FieldInputContext = {
  users: UserOption[];
  pipelines: PipelineWithStages[];
  /** Países y municipios de Colombia, si el formulario tiene direcciones. */
  geo?: { countries: string[]; departments: Record<string, string[]> };
  isNew?: boolean;
  /** Opciones que vienen de la base para los campos con `choices`. */
  choices?: { clientPriceBooks?: { id: string; name: string }[] };
};

/** Lo que el campo necesita de otros campos del formulario (valores iniciales). */
export type FieldLinks = {
  /** Cuenta elegida (campo `derived.from` o `lookupFilter`). */
  source?: string;
  /** Casilla `manualFlag` marcada. */
  manual?: boolean;
  /** Canal y mercado de la cuenta (etapa de oportunidades). */
  channel?: string | null;
  market?: string | null;
};

type LookupSelect = CustomEvent<{ name: string; item: LookupOption | null }>;

/** Escucha lo que se elige en los campos de relación del formulario. */
function useLookupSelect(ref: React.RefObject<HTMLElement | null>, handler: (name: string, item: LookupOption | null) => void) {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const on = (e: Event) => latest.current((e as LookupSelect).detail.name, (e as LookupSelect).detail.item);
    form.addEventListener("lookup:select", on);
    return () => form.removeEventListener("lookup:select", on);
  }, [ref]);
}

/** Etapa equivalente en otro pipeline (mismo tipo y probabilidad más cercana), como hace la base. */
function equivalentStage(stage: PipelineWithStages["stages"][number] | undefined, target: PipelineWithStages) {
  const same = target.stages.filter((s) => s.category === (stage?.category ?? "open"));
  const pool = same.length ? same : target.stages.filter((s) => s.category === "open");
  return [...pool].sort((a, b) => Math.abs(a.probability - (stage?.probability ?? 0)) - Math.abs(b.probability - (stage?.probability ?? 0)) || a.sort_order - b.sort_order)[0];
}

/**
 * Etapa de una oportunidad: solo las del pipeline del mercado y el canal de la cuenta. Al cambiar la cuenta, pasa a
 * la etapa equivalente del pipeline nuevo. Si ese pipeline no existe, lo avisa (la base no deja guardar).
 */
function StageSelect({ common, initialValue, pipelines, initialChannel, initialMarket }: {
  common: { id: string; name: string; "aria-invalid": boolean; required?: boolean };
  initialValue: string;
  pipelines: PipelineWithStages[];
  initialChannel: string | null;
  initialMarket: string | null;
}) {
  const t = useT();
  const ref = useRef<HTMLSelectElement>(null);
  const [link, setLink] = useState({ channel: initialChannel, market: marketOf(initialMarket) });
  const { channel, market } = link;
  const [value, setValue] = useState(initialValue);
  const allStages = pipelines.flatMap((p) => p.stages);
  const channelPipeline = pipelineFor(pipelines, market, channel);
  const current = pipelines.find((p) => p.stages.some((s) => s.id === value));
  const visible = channelPipeline
    ? [channelPipeline, ...(current && current.id !== channelPipeline.id ? [current] : [])]
    : pipelines.filter((p) => p.is_active || p.id === current?.id);

  useLookupSelect(ref, (name, item) => {
    if (name !== "account_id") return;
    const next = { channel: item?.channel ?? null, market: marketOf(item?.market) };
    setLink(next);
    const target = pipelineFor(pipelines, next.market, next.channel);
    if (target && !target.stages.some((s) => s.id === value)) setValue(equivalentStage(allStages.find((s) => s.id === value), target)?.id ?? "");
  });

  return (
    <>
      <select {...common} ref={ref} className="select" value={value} onChange={(e) => setValue(e.target.value)}>
        <Opt value="">— Selecciona la etapa —</Opt>
        {visible.map((p) => (
          <optgroup key={p.id} label={t(p.name)}>
            {p.stages.map((s) => (
              <option key={s.id} value={s.id}>{t(s.name)} ({s.probability}%)</option>
            ))}
          </optgroup>
        ))}
      </select>
      {channelPipeline && <p className="help">{t("Pipeline del")} {channel} · {t(market)}: {t(channelPipeline.name)}.</p>}
      {channel && !channelPipeline && (
        <p className="help text-warning">
          {t("No hay pipeline para el mercado {mercado} y el {canal}: pide a administración crearlo en Configuración → Pipelines.")
            .replace("{mercado}", t(market)).replace("{canal}", channel)}
        </p>
      )}
    </>
  );
}

/**
 * Relación ligada a otra del formulario: busca solo dentro de la cuenta elegida (`lookupFilter`) o se llena con
 * la cuenta del registro elegido en otro campo (`fillFrom`, p. ej. la cuenta de la oportunidad).
 */
function LinkedLookup({ field, id, invalid, initial, initialFilter }: {
  field: FieldDef; id: string; invalid: boolean; initial: { id: string; label: string } | null; initialFilter: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState(initialFilter);
  const [filled, setFilled] = useState<{ value: { id: string; label: string } | null; version: number }>({ value: initial, version: 0 });

  useLookupSelect(ref, (name, item) => {
    if (field.lookupFilter && name === field.lookupFilter) setFilter(item?.id ?? null);
    if (field.fillFrom && name === field.fillFrom && item?.account) {
      const account = item.account;
      setFilled((f) => ({ value: account, version: f.version + 1 }));
      // Los demás campos reaccionan como si se hubiera elegido a mano (direcciones, condiciones de pago).
      queueMicrotask(() => ref.current?.closest("form")?.dispatchEvent(
        new CustomEvent("lookup:select", { detail: { name: field.name, item: account } })));
    }
  });

  return (
    <div ref={ref}>
      <LookupInput key={filled.version} id={id} name={field.name} object={field.lookup!} invalid={invalid}
        initial={filled.value} filterAccount={filter} withLeads={field.lookupLeads} />
    </div>
  );
}

const termsCache = new Map<string, Promise<Record<string, string | null>>>();
function accountTerms(accountId: string) {
  if (!termsCache.has(accountId)) {
    // Si la consulta falla (sin conexión), no se recuerda la respuesta vacía: la próxima vez se vuelve a pedir.
    termsCache.set(accountId, fetch(`/api/cuenta-condiciones?id=${accountId}`).then((r) => (r.ok ? r.json() : {})).catch(() => {
      termsCache.delete(accountId);
      return {};
    }));
  }
  return termsCache.get(accountId)!;
}

/**
 * Campo que se toma de la cuenta (dirección, condiciones de pago): se ve sin editar y se actualiza al elegir la
 * cuenta. Con su casilla (`manualFlag`) marcada se escribe a mano.
 */
function DerivedInput({ common, field, initialValue, links }: {
  common: { id: string; name: string; "aria-invalid": boolean; required?: boolean };
  field: FieldDef;
  initialValue: string;
  links?: FieldLinks;
}) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const [manual, setManual] = useState(Boolean(links?.manual));
  const [fromAccount, setFromAccount] = useState(links?.manual ? "" : initialValue);
  const [typed, setTyped] = useState(links?.manual ? initialValue : "");

  const load = (accountId: string | null | undefined) => {
    if (!accountId) {
      setFromAccount("");
      return;
    }
    accountTerms(accountId).then((terms) => setFromAccount(terms[field.name] ?? ""));
  };
  // Nueva cotización con la cuenta ya elegida (desde la oportunidad), o la casilla marcada: se conoce el valor de la cuenta.
  useEffect(() => {
    const source = links?.source;
    if (source && (!initialValue || links?.manual)) accountTerms(source).then((terms) => setFromAccount(terms[field.name] ?? ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLookupSelect(ref, (name, item) => {
    if (name === field.derived?.from) load(item?.id);
  });
  useEffect(() => {
    const form = ref.current?.form;
    if (!form || !field.manualFlag) return;
    const onChange = (e: Event) => {
      const target = e.target as HTMLInputElement;
      if (target.name !== field.manualFlag) return;
      setManual(target.checked);
      // Al marcarla se parte de lo que trae la cuenta.
      if (target.checked) setTyped((v) => v || fromAccount);
    };
    form.addEventListener("change", onChange);
    return () => form.removeEventListener("change", onChange);
  }, [field.manualFlag, fromAccount]);

  return manual ? (
    <input {...common} ref={ref} type="text" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} />
  ) : (
    <input id={common.id} ref={ref} type="text" className="input" value={fromAccount} disabled placeholder={t("Se toma de la cuenta")} />
  );
}

type DeliveryPoint = { id: string; name: string; address: string; city: string; is_default: boolean };

/**
 * Punto de entrega de la cuenta elegida (tienda, sala o CEDI). Se piden cada vez, sin memoria: alguien pudo agregar
 * uno hace un momento. En un registro nuevo se propone el predeterminado de la cuenta.
 */
function DeliveryPointInput({ common, initialValue, source, isNew, savedName, visit = false }: {
  common: { id: string; name: string; "aria-invalid": boolean; required?: boolean };
  /** Punto visitado (no de entrega): obligatorio si la cuenta tiene puntos, con la salida «Otro lugar» y sin proponer uno. */
  visit?: boolean;
  initialValue: string;
  source?: string;
  isNew: boolean;
  savedName?: string;
}) {
  const ref = useRef<HTMLSelectElement>(null);
  const t = useT();
  const [points, setPoints] = useState<DeliveryPoint[] | null>(source ? null : []);
  // Una visita ya guardada sin punto fue a otro lugar (o es anterior a esta regla): se abre así, sin exigir elegir.
  const [value, setValue] = useState(visit && !isNew && !initialValue ? OTHER_PLACE : initialValue);
  const announce = (point: DeliveryPoint) => !visit && ref.current?.closest("form")?.dispatchEvent(new CustomEvent("delivery-point:select", { detail: point }));
  // Solo cuenta la respuesta de la última consulta, y nunca pisa lo que la persona ya eligió para esa cuenta.
  const request = useRef(0);
  const picked = useRef(false);
  const fetchPoints = (accountId: string, propose: boolean) => {
    const turn = ++request.current;
    fetch(`/api/cuenta-condiciones?id=${accountId}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((terms: { delivery_points?: DeliveryPoint[] }) => {
      if (turn !== request.current) return;
      const list = terms.delivery_points ?? [];
      setPoints(list);
      if (!propose || picked.current) return;
      const preferred = visit ? undefined : list.find((p) => p.is_default);
      setValue(preferred?.id ?? "");
      if (preferred) announce(preferred);
    });
  };
  const load = (accountId: string | null | undefined, propose: boolean) => {
    if (accountId) return fetchPoints(accountId, propose);
    setPoints([]);
    if (propose) setValue("");
  };
  useEffect(() => {
    if (source) fetchPoints(source, isNew && !initialValue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Tras un intento de guardar que no pasa, React restablece el formulario y una lista controlada vuelve a su primera
  // opción aunque el estado conserve lo elegido: se le devuelve lo elegido.
  const chosen = useRef(value);
  useEffect(() => {
    chosen.current = value;
  }, [value]);
  useEffect(() => {
    const select = ref.current;
    const form = select?.closest("form");
    if (!select || !form) return;
    const onReset = () => setTimeout(() => {
      if (select.value !== chosen.current) select.value = chosen.current;
    });
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);
  // Solo se propone de nuevo al cambiar de cuenta: que el buscador repita la misma no pisa lo que ya se eligió.
  const account = useRef(source ?? null);
  useLookupSelect(ref, (name, item) => {
    if (name !== "account_id" || (item?.id ?? null) === account.current) return;
    account.current = item?.id ?? null;
    picked.current = false;
    load(item?.id, true);
  });
  if (visit && points?.length === 0) {
    return (
      <>
        <input type="hidden" name={common.name} value="" />
        <p id={common.id} className="text-sm text-muted">{t("Esta cuenta no tiene tiendas ni puntos de venta creados.")}</p>
      </>
    );
  }
  return (
    <>
      <select {...common} required={visit ? Boolean(points?.length) : common.required} ref={ref} className="select" value={value}
        onChange={(e) => {
          picked.current = true;
          setValue(e.target.value);
          const point = points?.find((p) => p.id === e.target.value);
          if (point) announce(point);
        }}>
        <option value="">{t(visit ? "— Elige la tienda o el punto —" : "— La dirección de la cuenta —")}</option>
        {(points ?? []).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.city}</option>)}
        {value && value !== OTHER_PLACE && !(points ?? []).some((p) => p.id === value) && <option value={value}>{savedName ?? "…"}</option>}
        {visit && <option value={OTHER_PLACE}>{t("Otro lugar (no es un punto de la cuenta)")}</option>}
      </select>
      {!visit && points?.length === 0 && source && <p className="mt-1 text-xs text-muted">{t("Esta cuenta no tiene puntos de entrega. Agrégalos en la cuenta, en «Tiendas y puntos de entrega».")}</p>}
    </>
  );
}

/**
 * Texto que se propone con un dato de la cuenta (p. ej. la ciudad de entrega): se llena al elegir la cuenta y deja de
 * seguirla en cuanto el usuario escribe otra cosa.
 */
function AccountDefaultInput({ common, field, initialValue, source }: {
  common: { id: string; name: string; "aria-invalid": boolean; required?: boolean };
  field: FieldDef;
  initialValue: string;
  source?: string;
}) {
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const t = useT();
  const [value, setValue] = useState(initialValue);
  const typed = useRef(Boolean(initialValue));
  const load = (accountId: string | null | undefined) => {
    if (!accountId || typed.current) return;
    accountTerms(accountId).then((terms) => {
      if (!typed.current) setValue(terms[field.accountDefault!] ?? "");
    });
  };
  // Registro nuevo con la cuenta ya elegida (p. ej. la cotización que se crea desde la oportunidad).
  useEffect(() => {
    load(source);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLookupSelect(ref, (name, item) => {
    if (name === "account_id") load(item?.id);
  });
  // Al elegir un punto de entrega de la cuenta, la ciudad y la dirección son las de ese punto.
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form || !["delivery_city", "shipping_address"].includes(field.name)) return;
    const onPoint = (e: Event) => {
      const point = (e as CustomEvent<DeliveryPoint>).detail;
      typed.current = true;
      setValue(field.name === "delivery_city" ? point.city : `${point.name} · ${point.address}`);
    };
    form.addEventListener("delivery-point:select", onPoint);
    return () => form.removeEventListener("delivery-point:select", onPoint);
  }, [field.name]);
  const onChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    typed.current = e.target.value.trim() !== "";
    setValue(e.target.value);
  };
  if (field.type === "select") {
    return (
      <select {...common} ref={ref} className="select" value={value} onChange={onChange}>
        <option value="">{t("— Ninguno —")}</option>
        {(field.options ?? []).map((o) => <option key={o} value={o}>{field.optionLabels?.[o] ?? o}</option>)}
        {value && !(field.options ?? []).includes(value) && <option value={value}>{value}</option>}
      </select>
    );
  }
  return <input {...common} ref={ref} type="text" className="input" value={value} onChange={onChange} />;
}

function toDateTimeLocal(value: unknown) {
  if (!value) return "";
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  // Hora de Colombia (UTC-5, sin horario de verano).
  return new Date(d.getTime() - 5 * 3600000).toISOString().slice(0, 16);
}

/** Valores que se pueden elegir con lo elegido en cada lista que controla (vacío si falta alguna). */
function allowedOptions(field: FieldDef, controls: Record<string, string>) {
  const deps = field.dependsOn ?? [];
  if (deps.some((d) => !controls[d.field])) return [];
  return (field.options ?? []).filter((o) => deps.every((d) => d.optionsByController[controls[d.field]]?.includes(o)));
}

/**
 * Lista que depende de otras del mismo formulario (p. ej. Segmento según Mercado y Canal): solo ofrece
 * los valores que corresponden a lo elegido en todas y se vacía si el elegido deja de corresponder.
 */
function DependentSelect({
  common,
  field,
  initialValue,
  controllers,
}: {
  common: { id: string; name: string; "aria-invalid": boolean; required?: boolean };
  field: FieldDef;
  initialValue: string;
  controllers: { name: string; label: string; value: string }[];
}) {
  const t = useT();
  const ref = useRef<HTMLSelectElement>(null);
  const [controls, setControls] = useState<Record<string, string>>(() => Object.fromEntries(controllers.map((c) => [c.name, c.value])));
  const [value, setValue] = useState(initialValue);
  // Con la casilla que la libera marcada (un kit), la lista ofrece todos sus valores.
  const [free, setFree] = useState(false);
  const allowed = free ? field.options ?? [] : allowedOptions(field, controls);
  const missing = free ? [] : controllers.filter((c) => !controls[c.name]).map((c) => `«${c.label}»`);

  useEffect(() => {
    const form = ref.current?.form;
    const name = field.dependencyOffWhen;
    if (!form || !name) return;
    const box = () => form.elements.namedItem(name) as HTMLInputElement | null;
    const sync = () => setFree(Boolean(box()?.checked));
    sync();
    const onChange = (e: Event) => { if ((e.target as HTMLInputElement).name === name) sync(); };
    form.addEventListener("change", onChange);
    return () => form.removeEventListener("change", onChange);
  }, [field.dependencyOffWhen]);

  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const names = new Set((field.dependsOn ?? []).map((d) => d.field));
    const onChange = (e: Event) => {
      const target = e.target as HTMLSelectElement;
      if (!names.has(target.name)) return;
      const next = { ...controls, [target.name]: target.value };
      const ok = allowedOptions(field, next);
      setControls(next);
      if (!free) setValue((v) => (ok.includes(v) ? v : ""));
    };
    form.addEventListener("change", onChange);
    return () => form.removeEventListener("change", onChange);
  }, [field, controls, free]);

  return (
    <>
      <select {...common} ref={ref} className="select" value={value} onChange={(e) => setValue(e.target.value)}>
        <option value="">{t("— Ninguno —")}</option>
        {allowed.map((o) => (
          <option key={o} value={o}>{field.optionLabels?.[o] ?? o}</option>
        ))}
        {/* Un registro antiguo con una combinación que ya no corresponde conserva su valor hasta que se cambie. */}
        {value && !allowed.includes(value) && <option value={value}>{field.optionLabels?.[value] ?? value}</option>}
      </select>
      {missing.length > 0 && <p className="help">{t("Elige primero")} {missing.join(` ${t("y")} `)}.</p>}
    </>
  );
}

/**
 * Parte de una dirección. País: lista. Departamento y Ciudad: listas de Colombia (la ciudad según el
 * departamento); en otros países, texto libre. Escucha los cambios del país y el departamento de la misma
 * dirección en el formulario.
 */
function GeoInput({
  common,
  field,
  initialValue,
  initialPlace,
  geo,
}: {
  common: { id: string; name: string; "aria-invalid": boolean; required?: boolean };
  field: FieldDef;
  initialValue: string;
  initialPlace: { country: string; state: string };
  geo: NonNullable<FieldInputContext["geo"]>;
}) {
  const t = useT();
  const ref = useRef<HTMLElement>(null);
  const [place, setPlace] = useState(initialPlace);
  const [value, setValue] = useState(initialValue);
  const role = field.geoRole!;
  const names = field.geo!;

  useEffect(() => {
    const form = (ref.current as HTMLInputElement | null)?.form;
    if (!form) return;
    const onChange = (e: Event) => {
      const target = e.target as HTMLSelectElement;
      if (target.name === names.country && role !== "country") {
        setPlace((p) => ({ country: target.value, state: p.country === target.value ? p.state : "" }));
        setValue("");
      } else if (target.name === names.state && role === "city") {
        setPlace((p) => ({ ...p, state: target.value }));
        setValue("");
      }
    };
    form.addEventListener("change", onChange);
    return () => form.removeEventListener("change", onChange);
  }, [names, role]);

  const options = (list: string[]) => (
    <>
      <option value="">{t("— Ninguno —")}</option>
      {list.map((o) => <option key={o} value={o}>{o}</option>)}
      {value && !list.includes(value) && <option value={value}>{value}</option>}
    </>
  );
  const select = (list: string[], disabled = false) => (
    <select {...common} ref={ref as React.RefObject<HTMLSelectElement>} className="select" value={value} disabled={disabled}
      onChange={(e) => setValue(e.target.value)}>
      {options(list)}
    </select>
  );

  if (role === "country") return select(geo.countries);
  if (place.country !== "Colombia") {
    return <input {...common} ref={ref as React.RefObject<HTMLInputElement>} className="input" value={value} onChange={(e) => setValue(e.target.value)} />;
  }
  if (role === "state") return select(Object.keys(geo.departments));
  const cities = geo.departments[place.state] ?? [];
  return (
    <>
      {select(cities, !place.state && !value)}
      {!place.state && <p className="help">{t("Elige primero el departamento.")}</p>}
    </>
  );
}

export function FieldInput({
  field,
  value,
  relation,
  error,
  ctx,
  echo,
  dependency,
  place,
  links,
}: {
  field: FieldDef;
  value: unknown;
  relation?: { id?: string; name?: string; full_name?: string } | null;
  error?: string;
  ctx: FieldInputContext;
  /** Valor devuelto por el servidor tras un error de validación. */
  echo?: string;
  /** Lista dependiente: las listas del formulario que la controlan, con su valor inicial. */
  dependency?: { controllers: { name: string; label: string; value: string }[] };
  /** Dirección: país y departamento iniciales de la misma dirección. */
  place?: { country: string; state: string };
  /** Valores de otros campos del formulario que este campo necesita. */
  links?: FieldLinks;
}) {
  const t = useT();
  const id = `f-${field.name.replace(".", "-")}`;
  const invalid = Boolean(error);
  const str = echo ?? (value === null || value === undefined ? "" : String(value));
  const required = field.required || field.formRequired;
  const common = { id, name: field.name, "aria-invalid": invalid, required };

  let control: React.ReactNode;
  // Las listas simples llevan `key` con su valor: tras un intento fallido de guardar, React devuelve el formulario
  // a sus valores iniciales y en un <select> ya montado no aplica el `defaultValue` nuevo (volvía al valor anterior).
  // Un país nuevo empieza en Colombia; los registros existentes conservan lo que tenían.
  const geoValue = field.geoRole === "country" && !str && ctx.isNew && echo === undefined ? "Colombia" : str;
  const kind = field.geoRole && ctx.geo && place ? "geo" : field.derived ? "derived" : field.choices ? "choices"
    : field.accountDefault ? "accountDefault" : field.accountPicker ? "accountPicker" : field.type;
  switch (kind) {
    case "accountPicker":
      control = <DeliveryPointInput common={common} initialValue={str} source={links?.source} isNew={Boolean(ctx.isNew)}
        savedName={(relation as { name?: string } | null)?.name} visit={field.accountPicker === "visitPoints"} />;
      break;
    case "accountDefault":
      control = <AccountDefaultInput common={common} field={field} initialValue={str} source={links?.source} />;
      break;
    case "derived":
      control = <DerivedInput common={common} field={field} initialValue={str} links={links} />;
      break;
    case "choices":
      control = (
        <select key={str} {...common} className="select" defaultValue={str}>
          <option value="">{t("— Ninguna —")}</option>
          {(ctx.choices?.[field.choices!] ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          {str && !(ctx.choices?.[field.choices!] ?? []).some((o) => o.id === str) && (
            <option value={str}>{(relation as { name?: string } | null)?.name ?? str} ({t("inactiva")})</option>
          )}
        </select>
      );
      break;
    case "geo":
      control = <GeoInput common={common} field={field} initialValue={geoValue} initialPlace={place!} geo={ctx.geo!} />;
      break;
    case "textarea":
      control = <textarea {...common} className="textarea" defaultValue={str} rows={4} />;
      break;
    case "select":
      if (field.dependsOn?.length && dependency?.controllers.length) {
        control = <DependentSelect common={common} field={field} initialValue={str} {...dependency} />;
        break;
      }
      control = (
        <select key={str} {...common} className="select" defaultValue={str}>
          <option value="">{t("— Ninguno —")}</option>
          {(field.options ?? []).map((o) => (
            <option key={o} value={o}>{field.optionLabels?.[o] ?? o}</option>
          ))}
          {str && !(field.options ?? []).includes(str) && <option value={str}>{str} (inactivo)</option>}
        </select>
      );
      break;
    case "multiselect": {
      const selected = new Set(echo !== undefined ? echo.split("|") : Array.isArray(value) ? (value as string[]) : []);
      control = (
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 rounded-lg border border-line-strong p-2.5" id={id}>
          {(field.options ?? []).map((o) => (
            <label key={o} className="inline-flex items-center gap-1.5 text-sm">
              <input type="checkbox" name={field.name} value={o} defaultChecked={selected.has(o)} className="accent-[var(--brand)]" />
              {o}
            </label>
          ))}
        </div>
      );
      break;
    }
    case "checkbox": {
      const checked = echo !== undefined ? echo === "on" : value === true;
      return (
        <label className="flex items-center gap-2 pt-6 text-sm font-semibold">
          <input type="checkbox" name={field.name} defaultChecked={checked} className="h-4 w-4 accent-[var(--brand)]" />
          {field.label}
        </label>
      );
    }
    case "date":
      control = <input {...common} type="date" className="input" defaultValue={str.slice(0, 10)} />;
      break;
    case "datetime":
      control = <input {...common} type="datetime-local" className="input" defaultValue={echo ?? toDateTimeLocal(value)} />;
      break;
    case "number":
    case "percent":
      // Mismo formato que los montos (coma de miles, punto decimal); los números estándar son enteros.
      control = <AmountInput {...common} className="input num" defaultValue={str}
        decimals={field.type === "percent" || field.custom ? 2 : 0} />;
      break;
    case "currency":
      control = (
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted">$</span>
          <AmountInput {...common} className={`input num pl-6 ${field.currencyCode ? "pr-12" : ""}`} defaultValue={str} placeholder="0" />
          {field.currencyCode && (
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted">{field.currencyCode}</span>
          )}
        </div>
      );
      break;
    case "email":
      // Con varias direcciones el navegador no valida (su `multiple` solo admite comas); lo hace el servidor.
      control = <input {...common} type={field.multiple ? "text" : "email"} inputMode="email" autoCapitalize="none" className="input" defaultValue={str} />;
      break;
    case "phone":
      control = <input {...common} type="tel" className="input" defaultValue={str} />;
      break;
    case "url":
      control = <input {...common} type="url" className="input" defaultValue={str} placeholder="https://" />;
      break;
    case "user":
      control = (
        <select key={str} {...common} className="select" defaultValue={str}>
          <option value="">{t("— Yo —")}</option>
          {ctx.users.filter((u) => u.is_active || u.id === str).map((u) => (
            <option key={u.id} value={u.id}>{u.full_name}</option>
          ))}
        </select>
      );
      break;
    case "stage":
      control = <StageSelect common={common} initialValue={str} pipelines={ctx.pipelines} initialChannel={links?.channel ?? null} initialMarket={links?.market ?? null} />;
      break;
    case "lookup":
      if (field.lookupFilter || field.fillFrom) {
        control = (
          <LinkedLookup field={field} id={id} invalid={invalid} initialFilter={links?.source ?? null}
            initial={relation?.id ? { id: relation.id, label: relation.name ?? relation.full_name ?? "" } : null} />
        );
        break;
      }
      control = (
        <LookupInput
          id={id}
          name={field.name}
          object={field.lookup!}
          invalid={invalid}
          withLeads={field.lookupLeads}
          initial={relation?.id ? { id: relation.id, label: relation.name ?? relation.full_name ?? "" } : null}
        />
      );
      break;
    default:
      control = <input {...common} type="text" className="input" defaultValue={str} />;
  }

  return (
    <div>
      <label htmlFor={id} className="label">
        {field.label}
        {required && <span className="text-danger"> *</span>}
      </label>
      {control}
      {error ? <p className="error-text">{t(error)}</p> : field.help ? <p className="help">{t(field.help)}</p> : null}
    </div>
  );
}
