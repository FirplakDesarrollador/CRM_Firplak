"use client";

import { IntentLink } from "@/components/ui/IntentLink";
import { useT } from "@/lib/i18n/client";

export function Tabs({ tabs, active, basePath }: { tabs: { key: string; label: string; short?: string; count?: number }[]; active: string; basePath: string }) {
  const t = useT();
  return (
    <div role="tablist" className="tabs-ficha flex overflow-x-auto border-b border-line px-1">
      {tabs.map((tab, i) => (
        // `replace`: las pestañas son navegación dentro del registro, no pantallas nuevas. Así el gesto de volver (o el
        // botón Atrás) regresa a la lista como estaba, en vez de recorrer las pestañas que se tocaron.
        <IntentLink key={tab.key} role="tab" href={i === 0 ? basePath : `${basePath}?tab=${tab.key}`} scroll={false} replace
          aria-selected={active === tab.key} className="tab">
          {tab.short ? <><span className="max-md:hidden">{t(tab.label)}</span><span className="md:hidden">{t(tab.short)}</span></> : t(tab.label)}
          {tab.count !== undefined && <span className="badge">{tab.count}</span>}
        </IntentLink>
      ))}
    </div>
  );
}
