"use client";

import { useEffect, useRef, useState } from "react";
import { Tr } from "@/components/ui/Tr";
import type { Preferences } from "@/lib/session";

type View = Preferences["view"];

const VIEWS: { value: View; label: string; help: string; sample: number }[] = [
  { value: "compact", label: "Compacta", help: "Todo un poco más pequeño: caben más filas y tarjetas en la pantalla.", sample: 13 },
  { value: "normal", label: "Normal", help: "El tamaño de siempre.", sample: 15 },
  { value: "comfortable", label: "Cómoda", help: "Texto, botones y espacios más grandes, para leer con menos esfuerzo.", sample: 18 },
];

function applyView(value: View) {
  const root = document.documentElement;
  if (value === "normal") root.removeAttribute("data-view");
  else root.setAttribute("data-view", value);
}

/** Tamaño de toda la interfaz. Al elegir, la pantalla cambia para verlo; solo queda guardado con el botón del formulario. */
export function ViewField({ saved }: { saved: View }) {
  const [view, setView] = useState<View>(saved);
  const current = VIEWS.find((v) => v.value === view) ?? VIEWS[1];

  const savedRef = useRef(saved);
  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);

  useEffect(() => {
    applyView(view);
  }, [view]);

  // Si la persona se va sin guardar, vuelve lo que tenía.
  useEffect(() => () => applyView(savedRef.current), []);

  return (
    <fieldset>
      <legend className="label"><Tr>Tamaño de la vista</Tr></legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {VIEWS.map((v) => (
          <label key={v.value} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line-strong px-3 py-2.5 text-sm font-semibold has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
            <input type="radio" name="view" value={v.value} checked={view === v.value} onChange={() => setView(v.value)} className="accent-[var(--brand)]" />
            <span className="flex-1"><Tr>{v.label}</Tr></span>
            {/* La «A» muestra la proporción; va en px para que no cambie con la vista elegida. */}
            <span aria-hidden className="font-medium leading-none text-muted" style={{ fontSize: v.sample }}>A</span>
          </label>
        ))}
      </div>
      <p className="help"><Tr>{current.help}</Tr> <Tr>Cambia todo el CRM en este dispositivo y en los demás donde inicies sesión.</Tr></p>
    </fieldset>
  );
}
