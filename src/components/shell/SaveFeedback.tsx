"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useFormStatus } from "react-dom";
import { usePathname } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import { installNavStack, previousIsSame } from "./navStack";

// Señales de guardado en el celular (bajo 768 px), para que nadie dude de si lo que ingresó quedó:
//   1. `SlowSaveNote`: si guardar pasa de 2 s, el formulario explica que sigue guardando.
//   2. `OpeningNotice`: mientras llega la pantalla siguiente, la silueta de carga dice «Guardado. Abriendo…».
//   3. `SavedNotice`: al llegar, «✓ Cotización guardada» unos segundos. Sale solo si el servidor confirmó: la acción
//      que guarda deja la galleta `crm_guardado` (SAVED_COOKIE) y aquí se lee y se borra.
export const SAVED_COOKIE = "crm_guardado";

const SAVED_TEXT: Record<string, string> = {
  accounts: "Cuenta guardada", contacts: "Contacto guardado", leads: "Prospecto guardado", opportunities: "Oportunidad guardada",
  quotes: "Cotización guardada", orders: "Pedido guardado", activities: "Actividad guardada", cases: "Caso guardado",
  campaigns: "Campaña guardada", products: "Producto guardado",
};

type State = { /** Hay un guardado en curso. */ saving: boolean; /** Ese guardado ya pasó de 2 s. */ slow: boolean; /** Aviso de guardado a la vista. */ saved: string | null };
let state: State = { saving: false, slow: false, saved: null };
let savedTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const useStore = () => useSyncExternalStore(subscribe, () => state, () => state);

/** Dentro del formulario, junto a los botones: avisa cuando guardar tarda. También anota que hay un guardado en curso. */
export function SlowSaveNote() {
  const t = useT();
  const { pending } = useFormStatus();
  useEffect(() => {
    if (!pending) return;
    set({ saving: true, slow: false });
    const timer = setTimeout(() => set({ slow: true }), 2000);
    // Si guardó, la pantalla cambia sola y la silueta de carga lo dice. Cualquier toque posterior (Cancelar, la
    // flecha de volver, o seguir en el formulario tras un error del servidor) es otra cosa: ya no es «guardado».
    document.addEventListener("click", () => set({ saving: false }), { capture: true, once: true });
    return () => {
      clearTimeout(timer);
      set({ slow: false });
    };
  }, [pending]);
  const { slow } = useStore();
  if (!pending || !slow) return null;
  return (
    <p role="status" className="order-first basis-full px-1 text-center text-sm text-ink-2 md:hidden">
      {t("Sigue guardando. Con señal lenta puede tardar un poco; no cierres la app.")}
    </p>
  );
}

/** En las siluetas de carga: si se llegó aquí después de guardar, lo dice. */
export function OpeningNotice() {
  const t = useT();
  const { saving } = useStore();
  if (!saving) return null;
  return (
    <p role="status" data-testid="guardado-abriendo" className="flex items-center gap-2.5 rounded-lg border border-line bg-[var(--surface)] px-3.5 py-3 text-sm font-medium md:hidden">
      <Loader2 size={16} className="flex-none animate-spin" aria-hidden="true" /> {t("Guardado. Abriendo…")}
    </p>
  );
}

function readCookie() {
  const found = document.cookie.split("; ").find((c) => c.startsWith(`${SAVED_COOKIE}=`));
  if (!found) return null;
  document.cookie = `${SAVED_COOKIE}=; path=/; max-age=0`;
  return decodeURIComponent(found.slice(SAVED_COOKIE.length + 1));
}

/** En el layout del CRM: muestra «✓ … guardada» al llegar a la pantalla que sigue a un guardado confirmado. */
export function SavedNotice() {
  const t = useT();
  const pathname = usePathname();
  const { saved } = useStore();
  useEffect(installNavStack, []);
  useEffect(() => {
    const key = readCookie();
    if (key === null) {
      // Otra pantalla sin guardado de por medio: el aviso anterior no la acompaña.
      if (state.saved) set({ saved: null });
      return;
    }
    set({ saving: false, saved: SAVED_TEXT[key] ?? "Guardado" });
    // El reloj no depende de la pantalla: si se cambia de pantalla antes, el aviso igual se va.
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => set({ saved: null }), 3500);
    // Al guardar, el servidor cambia el formulario por la ficha en el historial. Si se venía de esa misma ficha
    // («Editar»), queda repetida: se retira una, y así volver lleva a la lista y no a la ficha otra vez.
    if (previousIsSame()) window.history.back();
  }, [pathname]);
  if (!saved) return null;
  return (
    <div className="pointer-events-none fixed inset-x-3 top-[calc(var(--safe-top,0px)+4.25rem)] z-40 md:hidden">
      <p role="status" data-testid="guardado-ok" className="aviso-guardado mx-auto flex max-w-md items-center gap-2.5 rounded-2xl border border-line bg-[var(--surface)] px-3.5 py-3 text-[0.95rem] font-medium text-success shadow-lg">
        <span className="grid size-6 flex-none place-items-center rounded-full bg-success text-[var(--surface)]"><Check size={15} strokeWidth={3} aria-hidden="true" /></span>
        {t(saved)}
      </p>
    </div>
  );
}
