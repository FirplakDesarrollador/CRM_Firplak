import { IntentLink } from "@/components/ui/IntentLink";
import { LinkPending } from "@/components/ui/LinkPending";
import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import type { FieldDef, ObjectDef } from "@/lib/objects";
import type { ListParams } from "@/lib/records/filters";
import type { Row } from "@/lib/records/data";
import { FieldValue, StageBadge } from "./FieldValue";
import { fieldValue } from "@/lib/objects";
import { formatNumber, formatPercent } from "@/lib/format";
import { Fmt } from "@/components/ui/Fmt";
import { Val } from "@/components/ui/Val";
import type { T } from "@/lib/i18n";
import { columnAlign } from "./column-align";
import { ProductPeek } from "@/components/products/ProductPeek";
import { SwipeRow } from "@/components/products/SwipeRow";
import { ListPager } from "./ListPager";
import { ListSort } from "./ListSort";
import { formatPrice, shownPrice, taxNote, type PriceBookInfo } from "@/lib/products/price-format";

/** Productos: la lista de precios elegida y el precio de cada producto de la página. */
export type ListPrice = { book: PriceBookInfo; byProduct: Record<string, number> };

function PriceCell({ price, id, t }: { price: ListPrice; id: string; t: T }) {
  const value = price.byProduct[id];
  if (value === undefined) return <span className="text-sm font-normal text-muted">{t("Sin precio")}</span>;
  return <span className="num font-semibold" data-testid="precio">{formatPrice(shownPrice(value, price.book), price.book.currency)}</span>;
}

export function hrefWith(path: string, current: Record<string, string>, patch: Record<string, string | null>) {
  const qs = new URLSearchParams(current);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === "") qs.delete(k);
    else qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

const UNSORTABLE = new Set(["lookup", "user", "stage", "multiselect"]);

type Rel = { id?: string; name?: string; full_name?: string; email?: string; color?: string; category?: string } | null;

/** Valor de un campo como texto simple, sin enlaces: va dentro de una fila que ya es un enlace. Vacío → null. */
function plain(field: FieldDef, row: Row): React.ReactNode {
  const value = fieldValue(row, field.name);
  const rel = (field.relation ? row[field.relation] : null) as Rel;
  if (field.type === "lookup" || field.type === "user" || (field.relation && rel)) {
    const name = rel?.name ?? rel?.full_name ?? rel?.email;
    return name ? (field.name === "pipeline_id" ? <Val>{name}</Val> : name) : null;
  }
  if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) return null;
  switch (field.type) {
    case "number": return formatNumber(value as number);
    case "percent": return formatPercent(value as number);
    case "date": return <Fmt date={String(value)} />;
    case "datetime": return <Fmt datetime={String(value)} />;
    case "select": return field.optionLabels?.[String(value)] ?? String(value);
    case "url": return String(value).replace(/^https?:\/\//, "");
    default: return String(value);
  }
}

const NOT_IN_SUBTITLE = new Set(["textarea", "multiselect", "checkbox", "currency", "stage"]);

/**
 * La lista en el celular: una fila por registro, tocable completa. Sale de las mismas columnas de la vista: la primera
 * es el título; a la derecha van el primer valor en dinero y el estado (etapa, o la primera lista de opciones); debajo
 * del título, los dos primeros datos con valor de las columnas que quedan.
 */
export function PhoneRows({ def, rows, columns, peek = false, emptyText, price, t = (s) => s, testId = "lista-filas" }: { def: ObjectDef; rows: Row[]; columns: FieldDef[]; peek?: boolean; emptyText: string; price?: ListPrice; t?: T; testId?: string }) {
  const [title, ...rest] = columns;
  const money = rest.find((c) => c.type === "currency");
  const state = rest.find((c) => c.type === "stage") ?? rest.find((c) => c.type === "select");
  const others = rest.filter((c) => c !== state && !NOT_IN_SUBTITLE.has(c.type));
  if (!title) return null;
  return (
    <ul className="lista-filas md:hidden" data-testid={testId}>
      {rows.length === 0 && <li className="px-4 py-14 text-center text-muted">{emptyText}</li>}
      {rows.map((row) => {
        const href = `${def.path}/${row.id}`;
        const sub = others.map((c) => ({ c, v: plain(c, row) })).filter((x) => x.v !== null).slice(0, 2);
        const stateValue = state ? (state.type === "stage" ? (row[state.relation!] as Rel)?.name : plain(state, row)) : null;
        const link = <IntentLink href={href} className="fila-enlace">{String(fieldValue(row, title.name) ?? "(sin nombre)")}<LinkPending /></IntentLink>;
        const body = (
          <>
            <div className="min-w-0 flex-1">
              <p className="fila-titulo">
                {peek ? <ProductPeek id={String(row.id)} name={String(row.name ?? "")} code={(row.product_code as string | null) ?? null}>{link}</ProductPeek> : link}
              </p>
              {sub.length > 0 && (
                <p className="fila-sub">{sub.map((x, i) => <span key={x.c.name}>{i > 0 && " · "}{x.v}</span>)}</p>
              )}
            </div>
            {(money || stateValue || price) && (
              <div className="fila-lado">
                {price && <span className="fila-monto"><PriceCell price={price} id={String(row.id)} t={t} /></span>}
                {money && <span className="fila-monto"><FieldValue field={money} row={row} /></span>}
                {state && stateValue && (state.type === "stage" ? <StageBadge stage={row[state.relation!] as Rel} /> : <span className="badge">{stateValue}</span>)}
              </div>
            )}
          </>
        );
        // Productos: la fila se desliza para agregarla a la selección y lleva su botón «+» en vez de la flecha.
        if (peek) return <SwipeRow key={row.id} id={String(row.id)} name={String(row.name ?? "")} code={(row.product_code as string | null) ?? null}>{body}</SwipeRow>;
        return (
          <li key={row.id} className="fila-lista" data-fila>
            {body}
            <ChevronRight size={18} className="flex-none text-muted" aria-hidden />
          </li>
        );
      })}
    </ul>
  );
}

export function ListTable({
  def,
  rows,
  count,
  params,
  current,
  basePath,
  emptyText,
  t = (s) => s,
  peek = false,
  price,
}: {
  def: ObjectDef;
  rows: Row[];
  count: number;
  params: ListParams;
  current: Record<string, string>;
  basePath: string;
  emptyText?: string;
  t?: T;
  /** Productos: dejar presionada una fila muestra su disponible y sus precios. */
  peek?: boolean;
  price?: ListPrice;
}) {
  const columns = params.columns
    .map((c) => def.fields.find((f) => f.name === c))
    .filter((f): f is FieldDef => Boolean(f));
  const pages = Math.max(1, Math.ceil(count / params.pageSize));
  const from = count === 0 ? 0 : (params.page - 1) * params.pageSize + 1;
  const to = Math.min(count, params.page * params.pageSize);

  return (
    <div className="card overflow-hidden" data-lista>
      <ListSort
        options={columns.filter((c) => c.sortable !== false && !UNSORTABLE.has(c.type)).map((c) => ({ name: c.name, label: c.label }))}
        field={params.sort.field} dir={params.sort.dir} basePath={basePath} current={current}
        labels={{ by: t("Ordenar por"), asc: t("Orden ascendente"), desc: t("Orden descendente") }}
      />
      <PhoneRows def={def} rows={rows} columns={columns} peek={peek} price={price} t={t} emptyText={emptyText ?? t("No hay registros que coincidan con esta vista.")} />
      <div className="lista-scroll max-md:hidden">
        <table className="table">
          <thead>
            <tr>
              {columns.map((col, index) => {
                const sortable = col.sortable !== false && !UNSORTABLE.has(col.type);
                const active = params.sort.field === col.name;
                const nextDir = active && params.sort.dir === "asc" ? "desc" : "asc";
                // El precio va justo después del nombre: al final quedaba detrás del desplazamiento horizontal.
                const priceHead = price && index === 0 ? (
                  <th key="_precio" className="text-right">
                    {t("Precio")}
                    <span className="block text-[0.7rem] font-normal normal-case tracking-normal text-brand">{t(taxNote(price.book))}</span>
                  </th>
                ) : null;
                return [
                  <th key={col.name} className={columnAlign(col.type)} aria-sort={active ? (params.sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                    {sortable ? (
                      // En columnas a la derecha la flecha va antes del título, para que el título quede al ras de las cifras.
                      <Link href={hrefWith(basePath, current, { sort: col.name, dir: nextDir, page: null })}
                        className={`inline-flex items-center gap-1 no-underline hover:text-ink ${columnAlign(col.type) === "text-right" ? "flex-row-reverse" : ""}`}>
                        {col.label}
                        {active && (params.sort.dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                      </Link>
                    ) : (
                      col.label
                    )}
                  </th>,
                  priceHead,
                ];
              })}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + (price ? 1 : 0)} className="py-14 text-center text-muted">
                  {emptyText ?? t("No hay registros que coincidan con esta vista.")}
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.id}>
                {columns.map((col, i) => [
                  <td key={col.name} className={columnAlign(col.type)}>
                    {peek && i === 0 ? (
                      <ProductPeek id={String(row.id)} name={String(row.name ?? "")} code={(row.product_code as string | null) ?? null}>
                        <FieldValue field={col} row={row} linkName={`${def.path}/${row.id}`} />
                      </ProductPeek>
                    ) : <FieldValue field={col} row={row} linkName={i === 0 ? `${def.path}/${row.id}` : undefined} />}
                  </td>,
                  price && i === 0 ? <td key="_precio" className="text-right"><PriceCell price={price} id={String(row.id)} t={t} /></td> : null,
                ])}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-sm text-muted">
        <span>{count === 0 ? `0 ${t("registros")}` : `${from}–${to} ${t("de")} ${count.toLocaleString("en-US")}`}</span>
        <ListPager
          page={params.page}
          pages={pages}
          prevHref={params.page <= 1 ? null : hrefWith(basePath, current, { page: String(params.page - 1) })}
          nextHref={params.page >= pages ? null : hrefWith(basePath, current, { page: String(params.page + 1) })}
          labels={{ prev: t("Anterior"), next: t("Siguiente"), page: t("Página"), of: t("de"), loading: t("Cargando…") }}
        />
      </div>
    </div>
  );
}
