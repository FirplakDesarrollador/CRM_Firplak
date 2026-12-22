import { IntentLink } from "@/components/ui/IntentLink";
import { ExternalLink } from "lucide-react";
import { fieldValue, OBJECTS, type FieldDef } from "@/lib/objects";
import { formatCurrency, formatNumber, formatPercent } from "@/lib/format";

import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
import { Val } from "@/components/ui/Val";
type Rel = { id?: string; name?: string; full_name?: string; email?: string; color?: string; category?: string } | null;

export function StageBadge({ stage }: { stage: Rel }) {
  if (!stage?.name) return <span className="text-muted">—</span>;
  const tone = stage.category === "won" ? "badge-success" : stage.category === "lost" ? "badge-danger" : "";
  return (
    <span className={`badge ${tone}`}>
      {stage.category === "open" && <span className="h-2 w-2 rounded-full" style={{ background: stage.color }} />}
      <Val>{stage.name}</Val>
    </span>
  );
}

/** Representación de solo lectura de un campo según su tipo. */
export function FieldValue({ field, row, linkName, linkClass = "link" }: { field: FieldDef; row: Record<string, unknown>; linkName?: string; /** Clase del enlace (nombre o registro relacionado). */ linkClass?: string }) {
  const value = fieldValue(row, field.name);
  const rel = (field.relation ? row[field.relation] : null) as Rel;

  if (linkName) {
    return <IntentLink href={linkName} className={linkClass}>{String(value ?? "(sin nombre)")}</IntentLink>;
  }

  switch (field.type) {
    case "lookup": {
      if (!rel?.id) return <span className="text-muted">—</span>;
      const target = OBJECTS[field.lookup!];
      return <IntentLink href={`${target.path}/${rel.id}`} className={linkClass}>{rel.name ?? rel.full_name}</IntentLink>;
    }
    case "user":
      return rel ? <span>{rel.full_name || rel.email}</span> : <span className="text-muted">—</span>;
    case "stage":
      return <StageBadge stage={rel} />;
    default:
      break;
  }

  if (field.name === "pipeline_id" && rel?.name) return <span><Val>{rel.name}</Val></span>;
  if (field.relation && rel) return <span>{rel.name ?? rel.full_name}</span>;
  if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) {
    return field.type === "checkbox" ? <span><Tr>No</Tr></span> : <span className="text-muted">—</span>;
  }

  switch (field.type) {
    case "currency":
      return <span className="num">{formatCurrency(value as number, field.currencyCode ?? (field.currencyField ? String(row[field.currencyField] ?? "COP") : "COP"))}</span>;
    case "number":
      return <span className="num">{formatNumber(value as number)}</span>;
    case "percent":
      return <span className="num">{formatPercent(value as number)}</span>;
    case "date":
      return <span><Fmt date={String(value)} /></span>;
    case "datetime":
      return <span><Fmt datetime={String(value)} /></span>;
    case "checkbox":
      return <span><Tr>{value === true || value === "true" ? "Sí" : "No"}</Tr></span>;
    case "email": {
      const list = String(value).split(/[;,]/).map((e) => e.trim()).filter(Boolean);
      if (list.length < 2) return <a href={`mailto:${value}`} className="link">{String(value)}</a>;
      return (
        <span className="flex flex-col gap-0.5">
          {list.map((e) => <a key={e} href={`mailto:${e}`} className="link break-all">{e}</a>)}
        </span>
      );
    }
    case "phone":
      return <a href={`tel:${String(value).replace(/\s/g, "")}`} className="link whitespace-nowrap">{String(value)}</a>;
    case "url":
      return (
        <a href={String(value)} target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1">
          {String(value).replace(/^https?:\/\//, "")} <ExternalLink size={12} />
        </a>
      );
    case "multiselect":
      return (
        <span className="flex flex-wrap gap-1">
          {(value as string[]).map((v) => <span key={v} className="badge badge-brand">{v}</span>)}
        </span>
      );
    case "select":
      return <span>{field.optionLabels?.[String(value)] ?? String(value)}</span>;
    case "textarea":
      return <span className="whitespace-pre-line">{String(value)}</span>;
    default:
      return <span>{String(value)}</span>;
  }
}
