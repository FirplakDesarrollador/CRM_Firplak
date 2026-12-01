"use client";

import Link from "next/link";
import { useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";

// Paginación de las listas. Cambiar de página es una transición: la tabla que ya está en pantalla se queda (atenuada)
// mientras llega la siguiente, en vez de cambiar toda la página por el esqueleto de carga. Al llegar, la lista vuelve a
// su inicio si quedó arriba de la pantalla (en el teléfono se pagina desde el final de la tabla).
export function ListPager({
  page, pages, prevHref, nextHref, labels,
}: {
  page: number;
  pages: number;
  prevHref: string | null;
  nextHref: string | null;
  labels: { prev: string; next: string; page: string; of: string; loading: string };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    const list = ref.current?.closest<HTMLElement>("[data-lista]");
    if (!list) return;
    if (pending) list.setAttribute("data-cargando", "");
    else list.removeAttribute("data-cargando");
  }, [pending]);

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const list = ref.current?.closest<HTMLElement>("[data-lista]");
    if (!list) return;
    list.querySelector<HTMLElement>(".lista-scroll")?.scrollTo({ top: 0 });
    if (list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: "start" });
  }, [page]);

  const go = (href: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    // Con Ctrl, Cmd o el botón del medio se abre en otra pestaña, como cualquier enlace.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    moved.current = true;
    start(() => router.push(href, { scroll: false }));
  };
  const button = (href: string | null, label: string, icon: React.ReactNode) =>
    href ? (
      <Link href={href} onClick={go(href)} className="btn btn-sm btn-icon" aria-label={label}>{icon}</Link>
    ) : (
      <span className="btn btn-sm btn-icon opacity-40" aria-disabled>{icon}</span>
    );

  return (
    <div ref={ref} className="flex items-center gap-1" aria-busy={pending || undefined}>
      {pending && <Loader2 size={15} className="animate-spin text-muted" role="status" aria-label={labels.loading} />}
      {button(prevHref, labels.prev, <ChevronLeft size={15} />)}
      <span className="px-2">{labels.page} {page} {labels.of} {pages}</span>
      {button(nextHref, labels.next, <ChevronRight size={15} />)}
    </div>
  );
}
