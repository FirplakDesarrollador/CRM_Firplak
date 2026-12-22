"use client";

import { useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import type { OfflineAccount } from "@/lib/offline/types";

/** Sin tildes ni mayúsculas, para que «bogota» encuentre «Bogotá». */
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const SHOWN = 30;

/**
 * Cliente de un formulario sin señal: se escribe y la lista se filtra, en vez de recorrer una lista desplegable con
 * todas las cuentas descargadas. El id elegido viaja en un campo oculto con `name`.
 */
export function ClientPicker({ id, name, accounts, value, onChange, unsent, emptyLabel, invalid }: {
  id: string;
  name: string;
  accounts: OfflineAccount[];
  value: string;
  onChange: (id: string) => void;
  /** Clientes creados sin señal que aún no llegan al CRM. */
  unsent: Set<string>;
  /** Texto del campo vacío (p. ej. «Sin cliente»). */
  emptyLabel: string;
  invalid?: { "aria-invalid": boolean; "aria-describedby"?: string };
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const selected = accounts.find((a) => a.id === value);
  const tag = (a: OfflineAccount) => `${a.name}${unsent.has(a.id) ? ` · ${t("sin enviar")}` : ""}`;
  const found = useMemo(() => {
    const words = plain(query ?? "").split(/\s+/).filter(Boolean);
    return words.length ? accounts.filter((a) => words.every((w) => plain(a.name).includes(w))) : accounts;
  }, [accounts, query]);
  const open = query !== null;
  const pick = (next: string) => {
    onChange(next);
    setQuery(null);
    input.current?.blur();
  };
  return (
    <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setQuery(null); }}>
      <input type="hidden" name={name} value={value} />
      <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input ref={input} id={id} type="search" role="combobox" aria-expanded={open} aria-controls={`${id}-lista`} aria-autocomplete="list"
        className="input pl-9 pr-11" autoComplete="off" enterKeyHint="search"
        placeholder={selected ? tag(selected) : t("Busca el cliente por nombre")}
        value={open ? query : selected ? tag(selected) : ""}
        onFocus={() => setQuery("")}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") { setQuery(null); input.current?.blur(); }
          if (e.key === "Enter") { e.preventDefault(); if (open && found.length > 0) pick(found[0].id); }
        }}
        {...invalid} />
      {selected && !open && (
        <button type="button" className="toque absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-muted" aria-label={t("Quitar el cliente")} onClick={() => onChange("")}>
          <X size={16} aria-hidden="true" />
        </button>
      )}
      {open && (
        <ul id={`${id}-lista`} role="listbox" className="lista-flotante absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto py-1">
          {found.slice(0, SHOWN).map((a) => (
            <li key={a.id} role="option" aria-selected={a.id === value}>
              <button type="button" className="flex min-h-11 w-full items-center px-3 py-2 text-left text-sm hover:bg-surface-2 active:bg-surface-3" onClick={() => pick(a.id)}>
                {tag(a)}
              </button>
            </li>
          ))}
          {found.length === 0 && <li className="px-3 py-3 text-sm text-muted">{t("Ningún cliente coincide.")}</li>}
          {found.length > SHOWN && <li className="px-3 py-2 text-xs text-muted">{t("Sigue escribiendo para ver menos resultados.")}</li>}
          {found.length === 0 || query ? null : <li className="border-t border-line px-3 py-2 text-xs text-muted">{emptyLabel}: {t("deja el campo vacío.")}</li>}
        </ul>
      )}
    </div>
  );
}
