import type { Metadata } from "next";
import Link from "next/link";
import { Info, PackageCheck, Percent, Tags } from "lucide-react";
import { ObjectListPage } from "@/components/records/ObjectListPage";
import { decodeFilters } from "@/lib/records/filters";
import { requireUser } from "@/lib/session";
import { PRODUCT_TOC_TYPES } from "@/lib/objects/picklists";
import { CartButton, CartSpacer } from "@/components/products/Cart";
import { PricePicker } from "@/components/products/PricePicker";
import { getPriceContext } from "@/lib/products/price-context";

import { Tr } from "@/components/ui/Tr";
export const metadata: Metadata = { title: "Productos" };

/** Filtro de un clic: productos con disponible real (En inventario − Comprometido en PT-01) mayor que cero. */
const IN_STOCK = { field: "available_qty", op: "gt", value: "0" } as const;

export default async function ProductsPage({ searchParams }: PageProps<"/productos">) {
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const prices = await getPriceContext(sp);
  const raw = typeof sp.f === "string" ? sp.f : "";
  const filters = decodeFilters(raw);
  const active = filters.some((f) => f.field === IN_STOCK.field && f.op === IN_STOCK.op);
  // El botón agrega o quita ese filtro y conserva lo demás (vista, búsqueda, otros filtros, columnas).
  const next = active ? filters.filter((f) => !(f.field === IN_STOCK.field && f.op === IN_STOCK.op)) : [...filters, IN_STOCK];
  const qs = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && k !== "f" && k !== "page" ? [[k, v]] : [])));
  if (next.length) qs.set("f", JSON.stringify(next));
  const href = qs.size ? `/productos?${qs.toString()}` : "/productos";
  // Tipo TOC de un clic: «De Línea» o «Sobre Pedido». Elegir uno quita el otro; tocar el elegido lo quita.
  const tocNow = filters.find((f) => f.field === "toc_type" && f.op === "eq")?.value ?? null;
  const tocHref = (value: string) => {
    const rest = filters.filter((f) => f.field !== "toc_type");
    const list = tocNow === value ? rest : [...rest, { field: "toc_type", op: "eq", value }];
    const q = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && k !== "f" && k !== "page" ? [[k, v]] : [])));
    if (list.length) q.set("f", JSON.stringify(list));
    return q.size ? `/productos?${q.toString()}` : "/productos";
  };
  // El ajuste masivo de precios actúa sobre lo que muestra la lista: lleva su vista, búsqueda y filtros.
  const adjustQs = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && ["q", "f", "view"].includes(k) ? [[k, v]] : [])));
  const adjustHref = adjustQs.size ? `/productos/ajustar-precios?${adjustQs.toString()}` : "/productos/ajustar-precios";
  return (
    <>
    <CartButton userId={user.id} />
    <ObjectListPage object="products" user={user} searchParams={sp} newHref="/productos/nuevo"
      newLabel="Nuevo producto" defaultViewName="Todos los productos" prices={prices}
      notice={!prices.book && prices.books.length > 0 ? (
        <p className="flex items-center gap-2 rounded-xl border border-dashed border-line px-4 py-3 text-sm text-muted" data-testid="precios-aviso">
          <Info size={16} className="shrink-0" />
          <span><strong className="font-semibold text-ink"><Tr>Elige una lista o un cliente</Tr></strong> <Tr>para ver precios y armar la selección con valores.</Tr></span>
        </p>
      ) : undefined}
      extraActions={
        <>
          <PricePicker books={prices.books} book={prices.book} account={prices.account} onlyPriced={prices.onlyPriced} />
          <Link href={href} className={`btn ${active ? "btn-primary" : ""}`} aria-pressed={active}
            title="En inventario menos comprometido en PT-01, mayor que cero">
            <PackageCheck size={16} /> <Tr>Con disponible</Tr>
          </Link>
          <div className="segmented" role="group" aria-label="Tipo TOC">
            {PRODUCT_TOC_TYPES.map((v) => (
              <Link key={v} href={tocHref(v)} aria-pressed={tocNow === v} className={`btn btn-sm border-0 ${tocNow === v ? "bg-brand text-[var(--brand-contrast)] hover:bg-brand" : "btn-ghost"}`}
                title={v === "De Línea" ? "Hay materia prima: entrega rápida y mínimos pequeños" : "La materia prima se compra para el negocio: de 45 a 60 días y mínimos de volumen"}>
                <Tr>{v}</Tr>
              </Link>
            ))}
          </div>
          {user.access.isAdmin && <Link href={adjustHref} className="btn"><Percent size={16} /> <Tr>Ajustar precios</Tr></Link>}
          <Link href="/productos/listas" className="btn"><Tags size={16} /> <Tr>Listas de precios</Tr></Link>
        </>
      } />
    <CartSpacer />
    </>
  );
}
