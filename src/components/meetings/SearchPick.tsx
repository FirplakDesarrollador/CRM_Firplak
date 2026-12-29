"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { useT } from "@/lib/i18n/client";

export type PickOption = { id: string; label: string; sub?: string | null };

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Lista desplegable con buscador sobre opciones que ya están en la pantalla (contactos de la cuenta, obras):
 * se abre al tocarla, filtra mientras se escribe (sin tildes ni mayúsculas) y se maneja con flechas y Enter.
 * `value` muestra lo elegido en el campo; sin `value` es un «agregar»: elige y queda lista para el siguiente.
 */
export function SearchPick({ options, value = null, onPick, label, placeholder, emptyText = "Sin resultados", testId }: {
  options: PickOption[];
  value?: PickOption | null;
  onPick: (option: PickOption) => void;
  label: string;
  placeholder: string;
  emptyText?: string;
  testId?: string;
}) {
  const t = useT();
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const shown = useMemo(() => {
    const q = plain(query.trim());
    return q ? options.filter((o) => plain(`${o.label} ${o.sub ?? ""}`).includes(q)) : options;
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) { setOpen(false); setQuery(""); } };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const choose = (option: PickOption) => { onPick(option); setOpen(false); setQuery(""); setActive(0); };
  const Icon = value ? ChevronDown : Search;
  return (
    <div ref={box} className="buscador-local" data-testid={testId}>
      <Icon size={15} className="buscador-local-icono" aria-hidden />
      <input
        className="input" role="combobox" aria-label={label} aria-expanded={open} aria-controls={listId} aria-autocomplete="list" autoComplete="off"
        placeholder={value ? value.label : t(placeholder)} data-elegido={value ? "" : undefined}
        value={open ? query : ""}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, shown.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          else if (e.key === "Enter") { e.preventDefault(); if (open && shown[active]) choose(shown[active]); }
          else if (e.key === "Escape") { setOpen(false); setQuery(""); }
          else if (e.key === "Tab") { setOpen(false); setQuery(""); }
        }} />
      {open && (
        <ul id={listId} role="listbox" aria-label={label} className="buscador-local-lista">
          {shown.length === 0 && <li className="px-3 py-2 text-sm text-muted">{t(emptyText)}</li>}
          {shown.map((o, i) => (
            <li key={o.id} role="option" aria-selected={value?.id === o.id}
              className={`buscador-local-opcion ${i === active ? "bg-brand-soft" : ""}`}
              onPointerEnter={() => setActive(i)} onPointerDown={(e) => e.preventDefault()} onClick={() => choose(o)}>
              <span className="font-medium">{o.label}</span>{o.sub ? <span className="text-muted"> · {o.sub}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
