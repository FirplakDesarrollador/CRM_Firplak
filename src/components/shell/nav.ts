import type { Access } from "@/lib/permissions";
import { can, canSystem } from "@/lib/permissions";
import type { T } from "@/lib/i18n";

export type NavItem = { href: string; label: string; icon: string };

export function navItems(access: Access, t: T = (s) => s): NavItem[] {
  const items: NavItem[] = [{ href: "/inicio", label: "Inicio", icon: "home" }];
  if (can(access, "leads", "read")) items.push({ href: "/prospectos", label: "Prospectos", icon: "leads" });
  if (can(access, "accounts", "read")) items.push({ href: "/cuentas", label: "Cuentas", icon: "accounts" });
  if (can(access, "contacts", "read")) items.push({ href: "/contactos", label: "Contactos", icon: "contacts" });
  if (can(access, "opportunities", "read")) items.push({ href: "/oportunidades", label: "Oportunidades", icon: "opportunities" });
  if (can(access, "quotes", "read")) items.push({ href: "/cotizaciones", label: "Cotizaciones", icon: "quotes" });
  if (can(access, "orders", "read")) items.push({ href: "/pedidos", label: "Pedidos", icon: "orders" });
  if (can(access, "products", "read")) items.push({ href: "/productos", label: "Productos", icon: "products" });
  if (can(access, "cases", "read")) items.push({ href: "/casos", label: "Casos", icon: "cases" });
  if (can(access, "campaigns", "read")) items.push({ href: "/campanas", label: "Campañas", icon: "campaigns" });
  if (can(access, "activities", "read")) items.push({ href: "/actividades", label: "Actividades", icon: "activities" });
  items.push({ href: "/aprobaciones", label: "Aprobaciones", icon: "approvals" });
  if (canSystem(access, "view_dashboards")) {
    items.push({ href: "/indicadores", label: "Indicadores", icon: "dashboard" });
    items.push({ href: "/metas", label: "Metas", icon: "goals" });
    items.push({ href: "/pronostico", label: "Pronóstico", icon: "forecast" });
    items.push({ href: "/informes", label: "Informes", icon: "reports" });
  }
  if (canSystem(access, "customize") || canSystem(access, "manage_users")) {
    items.push({ href: "/configuracion", label: "Configuración", icon: "settings" });
  }
  return items.map((i) => ({ ...i, label: t(i.label) }));
}

export type NavGroup = { label: string; href?: string; icon?: string; items?: NavItem[] };

/** Grupos de la barra en computador: seis entradas en vez de diecisiete (decisión de Luis, 13 dic 2026). */
const GROUPS: { label: string; hrefs: string[] }[] = [
  { label: "Clientes", hrefs: ["/cuentas", "/contactos", "/prospectos"] },
  { label: "Ventas", hrefs: ["/oportunidades", "/cotizaciones", "/pedidos", "/aprobaciones", "/productos"] },
  { label: "Indicadores", hrefs: ["/indicadores", "/pronostico", "/metas", "/informes"] },
  { label: "Más", hrefs: ["/casos", "/campanas", "/configuracion"] },
];

/**
 * Los mismos módulos de `navItems`, agrupados: Inicio · Clientes · Ventas · Actividades · Indicadores · Más.
 * Un grupo con un solo módulo permitido queda como enlace directo; uno vacío no aparece.
 */
export function navGroups(access: Access, t: T = (s) => s): NavGroup[] {
  const items = navItems(access, t);
  const by = new Map(items.map((i) => [i.href, i]));
  const group = (g: (typeof GROUPS)[number]): NavGroup | null => {
    const inside = g.hrefs.map((h) => by.get(h)).filter((i): i is NavItem => Boolean(i));
    if (inside.length === 0) return null;
    return inside.length === 1 ? { label: inside[0].label, href: inside[0].href, icon: inside[0].icon } : { label: t(g.label), items: inside };
  };
  const single = (href: string): NavGroup | null => { const i = by.get(href); return i ? { label: i.label, href: i.href, icon: i.icon } : null; };
  return [single("/inicio"), group(GROUPS[0]), group(GROUPS[1]), single("/actividades"), group(GROUPS[2]), group(GROUPS[3])]
    .filter((g): g is NavGroup => Boolean(g));
}
