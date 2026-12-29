"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Minus, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { addCatalogLines } from "@/lib/quotes/catalog-actions";
import { formatCurrency, formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

type Facet = { value: string; n: number };
type FilterKey = "family" | "item_group" | "design" | "color" | "size";
type Product = {
  id: string; name: string; product_code: string | null; family: string | null; design: string | null;
  color: string | null; size: string | null; unit: string | null; available_qty: number | null;
  unit_price: number | null; from_channel: boolean;
};
type Result = { currency: string; price_book: string | null; total: number; rows: Product[]; facets: Record<FilterKey, Facet[]> };
type Picked = { name: string; price: number; qty: number };

const FILTERS: { key: FilterKey; label: string; all: string }[] = [
  { key: "family", label: "Familia", all: "Todas" },
  { key: "item_group", label: "Grupo de Artículo", all: "Todos" },
  { key: "design", label: "Diseño", all: "Todos" },
  { key: "color", label: "Color", all: "Todos" },
  { key: "size", label: "Medida", all: "Todas" },
];
/** Con un diseño elegido, sus colores y medidas se eligen con botones: son las combinaciones de esa referencia. */
const QUICK: FilterKey[] = ["color", "size"];
const QUICK_MAX = 16;
const NO_FILTERS: Record<FilterKey, string> = { family: "", item_group: "", design: "", color: "", size: "" };

/**
 * Buscar en el catálogo sin salir de la cotización: texto libre (palabras en cualquier orden), filtros que se
 * acotan entre sí, precio de la lista de la cotización y varios productos de una vez. En el computador es un panel
 * a la derecha; en el celular ocupa la pantalla, con los filtros plegados y el botón de agregar fijo abajo.
 */
export function CatalogPicker({ quoteId, className = "" }: { quoteId: string; className?: string }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [onlyPriced, setOnlyPriced] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<Record<string, Picked>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const request = useRef(0);

  const query = useMemo(() => {
    const sp = new URLSearchParams();
    if (term.trim()) sp.set("q", term.trim());
    for (const { key } of FILTERS) if (filters[key]) sp.set(key, filters[key]);
    if (!onlyPriced) sp.set("precio", "0");
    return sp.toString();
  }, [term, filters, onlyPriced]);

  const load = useCallback(async (offset: number) => {
    const turn = ++request.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/cotizaciones/${quoteId}/catalogo?${query}${offset ? `&offset=${offset}` : ""}`);
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as Result;
      if (turn !== request.current) return;
      setResult((prev) => (offset && prev ? { ...data, rows: [...prev.rows, ...data.rows] } : data));
      setFailed(false);
    } catch {
      if (turn === request.current) setFailed(true);
    } finally {
      if (turn === request.current) setLoading(false);
    }
  }, [quoteId, query]);

  // Busca al abrir y cada vez que cambia lo pedido; al escribir espera un momento para no consultar en cada tecla.
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => void load(0), 220);
    return () => clearTimeout(timer);
  }, [open, load]);

  const show = () => {
    setOpen(true);
    setNotice(null);
    dialog.current?.showModal();
    // En el celular no se enfoca solo: el teclado taparía los resultados antes de ver el catálogo.
    if (window.matchMedia("(min-width: 768px)").matches) input.current?.focus();
  };
  const close = () => {
    dialog.current?.close();
    setOpen(false);
  };

  const setFilter = (key: FilterKey, value: string) => setFilters((f) => ({ ...f, [key]: value }));
  const active = FILTERS.filter(({ key }) => filters[key]);
  const setQty = (p: Product, qty: number) => setPicked((all) => {
    const next = { ...all };
    if (!Number.isFinite(qty) || qty <= 0 || p.unit_price === null) delete next[p.id];
    else next[p.id] = { name: p.name, price: p.unit_price, qty: Math.min(Math.floor(qty), 99999) };
    return next;
  });

  const items = Object.entries(picked);
  const total = items.reduce((sum, [, i]) => sum + i.price * i.qty, 0);
  const currency = result?.currency ?? "COP";

  const add = () => startSaving(async () => {
    const res = await addCatalogLines(quoteId, items.map(([id, i]) => ({ id, qty: i.qty })));
    if (!res.ok) {
      setNotice(res.message ?? t("No se pudo agregar. Intenta de nuevo."));
      return;
    }
    setPicked({});
    if (res.skipped.length) setNotice(`${t("Sin precio en la lista, no se agregaron")}: ${res.skipped.join(", ")}`);
    else close();
  });

  const options = (key: FilterKey) => result?.facets[key] ?? [];
  const quick = filters.design ? QUICK.filter((key) => { const n = options(key).length; return n > 1 && n <= QUICK_MAX; }) : [];

  return (
    <>
      <button type="button" className={`btn ${className}`} aria-haspopup="dialog" data-testid="catalogo-abrir" onClick={show}>
        <Search size={15} /> {t("Buscar en el catálogo")}
      </button>
      <dialog ref={dialog} aria-label={t("Buscar en el catálogo")} onClose={() => setOpen(false)} className="catalogo">
        <div className="catalogo-panel" data-testid="catalogo-panel">
          <header className="catalogo-cabeza">
            <div className="min-w-0">
              <h2 className="text-lg font-medium">{t("Buscar en el catálogo")}</h2>
              {result?.price_book && <p className="truncate text-sm text-muted">{t("Precios de")} {result.price_book} · {currency}</p>}
            </div>
            <button type="button" className="btn btn-icon btn-ghost flex-none" aria-label={t("Cerrar")} onClick={close}><X size={20} /></button>
          </header>

          <div className="catalogo-busqueda">
            <div className="relative min-w-0 flex-1">
              <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
              <input ref={input} type="search" className="input w-full pl-9" value={term} onChange={(e) => setTerm(e.target.value)}
                placeholder={t("Nombre, referencia, color o medida…")} aria-label={t("Buscar producto")} data-testid="catalogo-texto"
                autoComplete="off" enterKeyHint="search" />
            </div>
            <button type="button" className="btn md:hidden" aria-expanded={showFilters} aria-controls="catalogo-filtros" onClick={() => setShowFilters((v) => !v)}>
              <SlidersHorizontal size={16} /> {t("Filtros")}{active.length > 0 && <span className="badge badge-brand">{active.length}</span>}
            </button>
          </div>

          <div id="catalogo-filtros" className="catalogo-filtros" data-plegado={showFilters ? undefined : ""}>
            {FILTERS.map(({ key, label, all }) => (
              <label key={key} className="min-w-0">
                <span className="label">{t(label)}</span>
                <select className="input w-full" value={filters[key]} onChange={(e) => setFilter(key, e.target.value)} data-testid={`catalogo-filtro-${key}`}>
                  <option value="">{t(all)}</option>
                  {/* Lo elegido sigue en la lista aunque otro filtro lo deje sin productos. */}
                  {filters[key] && !options(key).some((o) => o.value === filters[key]) && <option value={filters[key]}>{filters[key]}</option>}
                  {options(key).map((o) => <option key={o.value} value={o.value}>{o.value} ({formatNumber(o.n)})</option>)}
                </select>
              </label>
            ))}
            <label className="catalogo-precio">
              <input type="checkbox" checked={onlyPriced} onChange={(e) => setOnlyPriced(e.target.checked)} data-testid="catalogo-con-precio" />
              <span>{t("Solo con precio en esta lista")}</span>
            </label>
          </div>

          {(active.length > 0 || quick.length > 0) && (
            <div className="catalogo-activos">
              {active.length > 0 && (
                <div className="catalogo-fichas" data-testid="catalogo-activos">
                  {active.map(({ key, label }) => (
                    <button key={key} type="button" className="catalogo-ficha" onClick={() => setFilter(key, "")} aria-label={`${t("Quitar filtro")}: ${t(label)} ${filters[key]}`}>
                      <span className="truncate">{filters[key]}</span> <X size={14} aria-hidden="true" />
                    </button>
                  ))}
                  {active.length > 1 && <button type="button" className="link text-sm" onClick={() => setFilters(NO_FILTERS)}>{t("Quitar filtros")}</button>}
                </div>
              )}
              {quick.map((key) => (
                <div key={key} className="catalogo-rapido" role="group" aria-label={t(FILTERS.find((f) => f.key === key)!.label)}>
                  <span className="catalogo-rapido-titulo">{t(FILTERS.find((f) => f.key === key)!.label)}</span>
                  <div className="catalogo-fichas catalogo-fichas-linea">
                    {options(key).map((o) => (
                      <button key={o.value} type="button" className="catalogo-opcion" aria-pressed={filters[key] === o.value}
                        onClick={() => setFilter(key, filters[key] === o.value ? "" : o.value)}>{o.value}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="catalogo-cuerpo" aria-busy={loading}>
            <p className="catalogo-cuenta" aria-live="polite" data-testid="catalogo-cuenta">
              {result ? `${formatNumber(result.total)} ${t(result.total === 1 ? "producto" : "productos")}` : t("Buscando…")}
            </p>
            {failed && <p className="error-text px-5 py-3 max-md:px-4">{t("No se pudo consultar el catálogo. Revisa la conexión e intenta de nuevo.")}</p>}
            {result && result.total === 0 && !failed && (
              <div className="px-5 py-10 text-center max-md:px-4">
                <p className="font-medium">{t("Ningún producto coincide")}</p>
                <p className="mt-1 text-sm text-muted">{t("Prueba con otras palabras o quita un filtro.")}</p>
                {onlyPriced && <button type="button" className="btn mt-4" onClick={() => setOnlyPriced(false)}>{t("Buscar también sin precio en esta lista")}</button>}
              </div>
            )}
            <ul className="divide-y divide-[var(--border)]">
              {result?.rows.map((p) => {
                const qty = picked[p.id]?.qty ?? 0;
                const detail = [p.product_code, p.color, p.size, p.available_qty !== null ? `${t("Disponible")} ${formatNumber(p.available_qty)}` : null].filter(Boolean).join(" · ");
                return (
                  <li key={p.id} className="catalogo-fila" data-testid="catalogo-fila" data-elegido={qty > 0 || undefined}>
                    <div className="min-w-0">
                      <p className="font-medium leading-snug">{p.name}</p>
                      {detail && <p className="mt-0.5 break-words text-sm text-muted">{detail}</p>}
                      <p className="num mt-1 text-sm">
                        {p.unit_price === null
                          ? <span className="text-muted">{t("Sin precio en esta lista")}</span>
                          : <><span className="font-semibold">{formatCurrency(p.unit_price, currency)}</span> <span className="text-muted">{t("c/u")}</span></>}
                        {p.from_channel && <span className="badge ml-2">{t("Precio de canal")}</span>}
                      </p>
                    </div>
                    {p.unit_price !== null && (qty === 0 ? (
                      <button type="button" className="btn flex-none" onClick={() => setQty(p, 1)} aria-label={`${t("Agregar")}: ${p.name}`}>
                        <Plus size={16} /> {t("Agregar")}
                      </button>
                    ) : (
                      <div className="flex flex-none items-center gap-1.5">
                        <button type="button" className="btn btn-icon" aria-label={`${t("Una menos de")} ${p.name}`} onClick={() => setQty(p, qty - 1)}><Minus size={16} /></button>
                        <input type="number" min={0} inputMode="numeric" className="input num h-10 w-16 text-center text-base font-medium" aria-label={`${t("Cantidad de")} ${p.name}`}
                          value={qty} onChange={(e) => setQty(p, Number(e.target.value))} onFocus={(e) => e.target.select()} />
                        <button type="button" className="btn btn-icon" aria-label={`${t("Una más de")} ${p.name}`} onClick={() => setQty(p, qty + 1)}><Plus size={16} /></button>
                      </div>
                    ))}
                  </li>
                );
              })}
            </ul>
            {result && result.rows.length < result.total && (
              <div className="p-4 text-center">
                <button type="button" className="btn" disabled={loading} onClick={() => void load(result.rows.length)}>
                  {loading ? t("Cargando…") : `${t("Ver más")} (${formatNumber(result.total - result.rows.length)})`}
                </button>
              </div>
            )}
          </div>

          <footer className="catalogo-pie">
            {notice && <p className="error-text w-full" role="alert">{notice}</p>}
            <p className="min-w-0 text-sm" data-testid="catalogo-resumen">
              {items.length === 0
                ? <span className="text-muted">{t("Elige productos y agrégalos todos de una vez.")}</span>
                : <><span className="font-medium">{formatNumber(items.length)} {t(items.length === 1 ? "producto" : "productos")}</span> · <span className="num font-semibold">{formatCurrency(total, currency)}</span></>}
            </p>
            <button type="button" className="btn btn-primary" disabled={items.length === 0 || saving} onClick={add} data-testid="catalogo-agregar">
              {saving ? t("Agregando…") : t("Agregar a la cotización")}
            </button>
          </footer>
        </div>
      </dialog>
    </>
  );
}
