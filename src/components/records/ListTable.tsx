import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { FieldDef, ObjectDef } from "@/lib/objects";
import type { ListParams } from "@/lib/records/filters";
import type { Row } from "@/lib/records/data";
import { FieldValue } from "./FieldValue";
import type { T } from "@/lib/i18n";
import { columnAlign } from "./column-align";
import { ProductPeek } from "@/components/products/ProductPeek";
import { ListPager } from "./ListPager";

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
}) {
  const columns = params.columns
    .map((c) => def.fields.find((f) => f.name === c))
    .filter((f): f is FieldDef => Boolean(f));
  const pages = Math.max(1, Math.ceil(count / params.pageSize));
  const from = count === 0 ? 0 : (params.page - 1) * params.pageSize + 1;
  const to = Math.min(count, params.page * params.pageSize);

  return (
    <div className="card overflow-hidden" data-lista>
      <div className="lista-scroll">
        <table className="table">
          <thead>
            <tr>
              {columns.map((col) => {
                const sortable = col.sortable !== false && !UNSORTABLE.has(col.type);
                const active = params.sort.field === col.name;
                const nextDir = active && params.sort.dir === "asc" ? "desc" : "asc";
                return (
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
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length} className="py-14 text-center text-muted">
                  {emptyText ?? t("No hay registros que coincidan con esta vista.")}
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.id}>
                {columns.map((col, i) => (
                  <td key={col.name} className={columnAlign(col.type)}>
                    {peek && i === 0 ? (
                      <ProductPeek id={String(row.id)} name={String(row.name ?? "")} code={(row.product_code as string | null) ?? null}>
                        <FieldValue field={col} row={row} linkName={`${def.path}/${row.id}`} />
                      </ProductPeek>
                    ) : <FieldValue field={col} row={row} linkName={i === 0 ? `${def.path}/${row.id}` : undefined} />}
                  </td>
                ))}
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
