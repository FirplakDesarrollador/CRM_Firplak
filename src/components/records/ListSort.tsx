"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp } from "lucide-react";

// Orden de la lista en el celular, donde no hay encabezados de tabla que tocar.
export function ListSort({
  options, field, dir, basePath, current, labels,
}: {
  options: { name: string; label: string }[];
  field: string;
  dir: "asc" | "desc";
  basePath: string;
  current: Record<string, string>;
  labels: { by: string; asc: string; desc: string };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (options.length === 0) return null;
  const go = (sort: string, d: "asc" | "desc") => {
    const qs = new URLSearchParams(current);
    qs.set("sort", sort);
    qs.set("dir", d);
    qs.delete("page");
    start(() => router.push(`${basePath}?${qs}`, { scroll: false }));
  };
  const known = options.some((o) => o.name === field);
  return (
    <div className={`flex items-center gap-2 border-b border-line px-3 py-2 md:hidden ${pending ? "opacity-60" : ""}`}>
      <label className="relative min-w-0 flex-1">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted">{labels.by}</span>
        <select className="select lista-orden" aria-label={labels.by} value={known ? field : ""} onChange={(e) => go(e.target.value, dir)}>
          {!known && <option value="" disabled />}
          {options.map((o) => <option key={o.name} value={o.name}>{o.label}</option>)}
        </select>
      </label>
      <button type="button" className="btn btn-icon flex-none" aria-label={dir === "asc" ? labels.asc : labels.desc} disabled={!known}
        onClick={() => go(field, dir === "asc" ? "desc" : "asc")}>
        {dir === "asc" ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
      </button>
    </div>
  );
}
