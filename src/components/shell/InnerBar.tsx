"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { ChevronLeft } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import type { NavItem } from "./nav";

// En el celular, las pantallas internas (ficha, crear, editar) cambian la barra superior: flecha de volver y título
// en lugar del logo, el buscador queda como ícono y sale el botón «+» (reglas `.barra-interna` en globals.css).
// La página dice su título y a dónde vuelve con <BarInfo>; mientras llega, la barra muestra el nombre del módulo.
type Info = { title: string; subtitle?: string; back?: string };

let current: Info | null = null;
const listeners = new Set<() => void>();
function publish(info: Info | null) {
  current = info;
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const MODULES = ["cuentas", "contactos", "prospectos", "oportunidades", "cotizaciones", "pedidos", "productos", "casos", "campanas", "actividades"];
// Segundo tramo que es otra pantalla principal del módulo, no un registro.
const MAIN = ["pipeline", "calendario", "listas", "importar-sap"];

/** Si la ruta es una pantalla interna, devuelve su módulo y la ruta a la que vuelve por defecto. */
export function innerRoute(pathname: string): { module: string; back: string } | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length < 2 || !MODULES.includes(parts[0]) || MAIN.includes(parts[1])) return null;
  return { module: `/${parts[0]}`, back: `/${parts.slice(0, -1).join("/")}` };
}

/** La página interna informa su título y su «volver». `list`: ruta de la lista, que se abre con los filtros como quedaron. */
export function BarInfo({ title, subtitle, back, list }: { title: string; subtitle?: string; back?: string; list?: string }) {
  useEffect(() => {
    let href = back ?? list;
    if (list) {
      try {
        const search = sessionStorage.getItem(`lista:${list}`);
        if (search) href = `${list}?${search}`;
      } catch {
        // Sin almacenamiento: vuelve a la lista sin filtros.
      }
    }
    const info = { title, subtitle, back: href };
    publish(info);
    // La pantalla siguiente puede publicar la suya antes de que esta se desmonte: solo se borra lo propio.
    return () => { if (current === info) publish(null); };
  }, [title, subtitle, back, list]);
  return null;
}

/** Flecha de volver y título de la barra superior en pantallas internas; solo se ve en el celular. */
export function InnerBar({ items }: { items: NavItem[] }) {
  const t = useT();
  const pathname = usePathname();
  const info = useSyncExternalStore(subscribe, () => current, () => null);
  const route = innerRoute(pathname);
  if (!route) return null;
  const moduleLabel = items.find((i) => i.href === route.module)?.label ?? "";
  return (
    <div className="barra-interna" data-testid="barra-interna">
      <Link href={info?.back ?? route.back} className="barra-atras" aria-label={t("Volver")}>
        <ChevronLeft size={26} aria-hidden="true" />
      </Link>
      <p className="barra-titulo">
        <span>{info?.title ?? moduleLabel}</span>
        {info?.subtitle && <small>{t(info.subtitle)}</small>}
      </p>
    </div>
  );
}
