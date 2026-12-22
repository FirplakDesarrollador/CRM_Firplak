import Link from "next/link";
import { Plus } from "lucide-react";
import type { FieldDef, ObjectDef } from "@/lib/objects";
import type { Row } from "@/lib/records/data";
import { FieldValue } from "./FieldValue";
import { PhoneRows } from "./ListTable";
import { RelatedLimit } from "./RelatedLimit";

import { Tr } from "@/components/ui/Tr";
import { columnAlign } from "./column-align";
export function RelatedList({
  def,
  title,
  rows,
  columns,
  newHref,
  viewAllHref,
  emptyText,
  limit = 5,
}: {
  def: ObjectDef;
  title: string;
  rows: Row[];
  columns: string[];
  newHref?: string;
  viewAllHref?: string;
  emptyText?: string;
  /** Cuántas filas se ven antes de «Ver más»; 0 = todas. */
  limit?: number;
}) {
  const fields = columns.map((c) => def.fields.find((f) => f.name === c)).filter((f): f is FieldDef => Boolean(f));
  return (
    <section className="card overflow-hidden">
      <div className="card-header">
        <h2 className="card-title"><Tr>{title}</Tr> <span className="badge">{rows.length}</span></h2>
        <div className="flex gap-2">
          {viewAllHref && rows.length > 0 && <Link href={viewAllHref} className="btn btn-sm btn-ghost"><Tr>Ver todo</Tr></Link>}
          {newHref && <Link href={newHref} className="btn btn-sm"><Plus size={14} /> <Tr>Nuevo</Tr></Link>}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted"><Tr>{emptyText ?? "Sin registros relacionados."}</Tr></p>
      ) : (
        <RelatedLimit total={limit > 0 ? rows.length : 0} first={limit}>
        {/* En el celular, una fila tocable por registro (como en las listas); en computador, la tabla. */}
        <PhoneRows def={def} rows={rows} columns={fields} emptyText="" testId="relacionados-filas" />
        <div className="overflow-x-auto max-md:hidden">
          <table className="table">
            <thead>
              <tr>{fields.map((f) => <th key={f.name} className={columnAlign(f.type)}>{f.label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  {fields.map((f, i) => (
                    <td key={f.name} className={columnAlign(f.type)}>
                      <FieldValue field={f} row={row} linkName={i === 0 ? `${def.path}/${row.id}` : undefined} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </RelatedLimit>
      )}
    </section>
  );
}
