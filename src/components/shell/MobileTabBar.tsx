"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { OBJECT_ICONS } from "@/components/ui/icons";
import { useT } from "@/lib/i18n/client";
import type { NavItem } from "./nav";

// Símbolos de la barra móvil. El relleno de la pestaña activa deja visibles los recortes.
const tabSymbols: Record<string, (active: boolean) => React.ReactNode> = {
  home: (active) => (
    <>
      <path d="M1.5 10.5 11 2.7a1.6 1.6 0 0 1 2 0l9.5 7.8" />
      <path fill={active ? "currentColor" : "none"} d="M4 8.5v11A1.5 1.5 0 0 0 5.5 21H9v-7h6v7h3.5a1.5 1.5 0 0 0 1.5-1.5v-11L12 2z" />
    </>
  ),
  accounts: (active) => (
    <>
      <path d="M3 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17H3ZM15 7h5a1 1 0 0 1 1 1v13h-6" />
      <path fill="currentColor" stroke="none" fillRule="evenodd"
        d={`${active ? "M3 3h12v4h6v14H3Z" : ""} M6 6h2v2H6z M10 6h2v2h-2z M6 11h2v2H6z M10 11h2v2h-2z M6 16h2v2H6z M10 16h2v2h-2z M17 11h2v2h-2z M17 16h2v2h-2z`} />
    </>
  ),
  opportunities: (active) => (
    <path fill={active ? "currentColor" : "none"} d="M3.5 3.5H7v17H3.5A2 2 0 0 1 1.5 18.5v-13a2 2 0 0 1 2-2Z M10 3.5h4v17h-4z M17 3.5h3.5a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H17z" />
  ),
  activities: () => (
    <>
      <rect x="2.5" y="2.5" width="19" height="19" rx="3" />
      <path d="M3 8h18" />
      <path fill="currentColor" stroke="none" d="M3 5q0-2 2-2h14q2 0 2 2v3H3z M6 11h2v2H6z M11 11h2v2h-2z M16 11h2v2h-2z M6 16h2v2H6z M11 16h2v2h-2z M16 16h2v2h-2z" />
    </>
  ),
  more: (active) => (
    <>
      <circle cx="12" cy="12" r="10" />
      <path fill="currentColor" stroke="none" fillRule="evenodd"
        d={`${active ? "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z" : ""} M5.5 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0Z M10.5 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0Z M15.5 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0Z`} />
    </>
  ),
};

function TabIcon({ name, active }: { name: string; active: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {tabSymbols[name]?.(active)}
    </svg>
  );
}

// Accesos fijos de la barra inferior en el celular; el resto queda en «Más».
const PRIMARY = ["/inicio", "/cuentas", "/oportunidades", "/actividades"];
const LABELS: Record<string, string> = { "/oportunidades": "Pipeline" };
const HREFS: Record<string, string> = { "/oportunidades": "/oportunidades/pipeline" };

/** La barra se esconde al bajar por la página y vuelve al subir, para dejarle la pantalla al contenido. */
function useHiddenOnScrollDown(paused: boolean) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      // El rebote de iOS da posiciones negativas o más allá del final: no cuentan como dirección.
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const y = Math.min(Math.max(window.scrollY, 0), Math.max(max, 0));
      const delta = y - last;
      if (Math.abs(delta) < 6) return;
      last = y;
      setHidden(delta > 0 && y > 80);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return hidden && !paused;
}

/** Barra de navegación inferior para pantallas pequeñas (y la app instalada en el celular). */
export function MobileTabBar({ items }: { items: NavItem[] }) {
  const t = useT();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const primary = PRIMARY.map((href) => items.find((i) => i.href === href)).filter((i): i is NavItem => Boolean(i));
  const rest = items.filter((i) => !PRIMARY.includes(i.href));
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  // Con «Más» abierto, o con el foco del teclado dentro (no el de un toque), la barra no se esconde.
  const [focused, setFocused] = useState(false);
  const moreSelected = open || rest.some((i) => isActive(i.href));
  const hidden = useHiddenOnScrollDown(open || focused);

  return (
    <>
      {open && (
        <div className="fixed inset-0 z-40 bg-black/40 md:hidden" onClick={() => setOpen(false)}>
          <nav aria-label={t("Más módulos")} onClick={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 max-h-[75dvh] overflow-y-auto rounded-t-[20px] border-t border-line bg-[var(--surface)] p-3 pb-[calc(env(safe-area-inset-bottom)+5rem)]">
            <div className="mb-2 flex items-center justify-between px-1">
              <p className="eyebrow">{t("Módulos")}</p>
              <button type="button" className="btn btn-icon btn-ghost" onClick={() => setOpen(false)} aria-label={t("Cerrar")}><X size={18} /></button>
            </div>
            <ul className="grid grid-cols-3 gap-2">
              {rest.map((item) => {
                const Icon = OBJECT_ICONS[item.icon];
                return (
                  <li key={item.href}>
                    <Link href={item.href} aria-current={isActive(item.href) ? "page" : undefined} onClick={() => setOpen(false)}
                      className={`flex flex-col items-center gap-1 rounded-[12px] border px-2 py-3 text-center text-xs no-underline ${isActive(item.href) ? "border-[var(--accent)] bg-accent-soft text-[var(--accent)]" : "border-line text-ink"}`}>
                      {Icon && <Icon size={20} />}
                      <span className="leading-tight">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>
      )}
      <nav aria-label={t("Navegación principal")} data-oculta={hidden ? "true" : undefined}
        onFocus={(e) => setFocused(e.target.matches(":focus-visible"))} onBlur={() => setFocused(false)}
        className="dock fixed z-50 md:hidden">
        <ul style={{ "--dock-count": primary.length + 1 } as React.CSSProperties}>
          {primary.map((item) => {
            const href = HREFS[item.href] ?? item.href;
            const active = isActive(item.href);
            const selected = active && !open;
            return (
              <li key={item.href}>
                <Link href={href} aria-current={active ? "page" : undefined} onClick={() => setOpen(false)}
                  className={selected ? "dock-active" : undefined}>
                  <TabIcon name={item.icon} active={selected} />
                  <span>{LABELS[item.href] ? t(LABELS[item.href]) : item.label}</span>
                </Link>
              </li>
            );
          })}
          <li>
            <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
              className={moreSelected ? "dock-active" : undefined}>
              <TabIcon name="more" active={moreSelected} />
              <span>{t("Más")}</span>
            </button>
          </li>
        </ul>
      </nav>
    </>
  );
}
