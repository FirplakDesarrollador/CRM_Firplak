"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { Dropdown, menuItemClass } from "@/components/ui/Dropdown";
import { OBJECT_ICONS } from "@/components/ui/icons";
import type { NavGroup } from "./nav";

/** Barra de módulos en computador: seis entradas; las que agrupan varios módulos abren una lista. */
export function NavTabs({ groups }: { groups: NavGroup[] }) {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  return (
    <nav aria-label="Módulos" className="shell-chrome shell-bar relative z-20">
      <div className="nav-grupos mx-auto flex max-w-[1600px] px-4 sm:px-6">
        {groups.map((g) => {
          if (g.href) {
            return <Link key={g.href} href={g.href} className="tab flex-none" aria-current={isActive(g.href) ? "page" : undefined}>{g.label}</Link>;
          }
          const items = g.items ?? [];
          const current = items.find((i) => isActive(i.href));
          return (
            <Dropdown key={g.label} label={g.label} align="left" className={`tab flex-none ${current ? "tab-activa" : ""}`}
              trigger={<>{g.label}{current && <span className="tab-dentro">· {current.label}</span>}<ChevronDown size={14} aria-hidden="true" /></>}>
              {items.map((i) => {
                const Icon = OBJECT_ICONS[i.icon];
                return (
                  <Link key={i.href} href={i.href} role="menuitem" className={menuItemClass} aria-current={isActive(i.href) ? "page" : undefined}>
                    {Icon && <Icon size={15} className="text-muted" />} {i.label}
                  </Link>
                );
              })}
            </Dropdown>
          );
        })}
      </div>
    </nav>
  );
}
