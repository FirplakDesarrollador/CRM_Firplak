"use client";

import { FOCUS_LINES } from "@/lib/objects/picklists";
import { useT } from "@/lib/i18n/client";

/**
 * Enfoque de una visita o una reunión: casillas con forma de pastilla, a la medida del dedo. Es opcional.
 * `selected` trae las ya marcadas (un borrador o lo que se está corrigiendo).
 */
export function FocusPicker({ selected = [] }: { selected?: string[] }) {
  const t = useT();
  return (
    <fieldset>
      <legend className="label">{t("Enfoque")} <span className="font-normal text-muted">· {t("opcional")}</span></legend>
      <div className="flex flex-wrap gap-2">
        {FOCUS_LINES.map((line) => (
          <label key={line} className="enfoque-opcion">
            <input type="checkbox" name="focus_lines" value={line} defaultChecked={selected.includes(line)} className="sr-only" />
            <span>{line}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
