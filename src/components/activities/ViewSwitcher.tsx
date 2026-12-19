import Link from "next/link";
import { Tr } from "@/components/ui/Tr";
import { CalendarDays, CalendarRange, List } from "lucide-react";

/** Agenda · Calendario · Lista para el módulo de actividades. */
export function ActivityViewSwitcher({ active }: { active: "agenda" | "calendario" | "lista" }) {
  const items = [
    { key: "agenda", href: "/actividades", label: "Agenda", Icon: CalendarDays },
    { key: "calendario", href: "/actividades/calendario", label: "Calendario", Icon: CalendarRange },
    { key: "lista", href: "/actividades?vista=lista", label: "Lista", Icon: List },
  ] as const;
  return (
    <div className="segmented max-md:w-full" role="group" aria-label="Vista">
      {items.map(({ key, href, label, Icon }) => (
        <Link key={key} href={href} aria-current={active === key ? "page" : undefined}
          className={`btn btn-sm border-0 max-md:flex-1 ${active === key ? "bg-brand text-[var(--brand-contrast)] hover:bg-brand" : "btn-ghost"}`}>
          <Icon size={14} /> <Tr>{label}</Tr>
        </Link>
      ))}
    </div>
  );
}
