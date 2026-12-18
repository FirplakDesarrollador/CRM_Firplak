import Link from "next/link";
import { Plus } from "lucide-react";
import { ObjectIcon } from "@/components/ui/icons";
import { Alert } from "@/components/ui/Alert";
import { can, canSystem } from "@/lib/permissions";
import type { CurrentUser } from "@/lib/session";
import type { ObjectKey } from "@/lib/objects";
import { getListViews, getObjectDef, getPipelines, getUsers, listRecords } from "@/lib/records/data";
import { parseListParams } from "@/lib/records/filters";
import { ListTable } from "./ListTable";
import { TEAM_OBJECTS, type TeamObject } from "@/lib/teams/config";
import { ListToolbar } from "./ListToolbar";
import { getLocale } from "@/lib/i18n/server";
import { makeT } from "@/lib/i18n";
import { getPrices, type PriceContext } from "@/lib/products/price-context";

type SP = Record<string, string | string[] | undefined>;

export function flatParams(sp: SP): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) {
    const value = Array.isArray(v) ? v[0] : v;
    if (value) out[k] = value;
  }
  return out;
}
import { RememberList } from "./ListMemory";

export async function ObjectListPage({
  object,
  user,
  searchParams,
  newHref,
  newLabel,
  extraActions,
  defaultViewName,
  notice,
  prices,
}: {
  object: ObjectKey;
  user: CurrentUser;
  searchParams: SP;
  newHref: string;
  newLabel: string;
  extraActions?: React.ReactNode;
  defaultViewName?: string;
  /** Aviso entre el encabezado y la barra de filtros. */
  notice?: React.ReactNode;
  /** Productos: la lista de precios elegida; agrega la columna «Precio». */
  prices?: PriceContext;
}) {
  const [def, views, users, pipelines, locale] = await Promise.all([getObjectDef(object), getListViews(object), getUsers(), getPipelines(), getLocale()]);
  const t = makeT(locale);
  if (locale === "en") {
    defaultViewName = `All ${def.plural.toLowerCase()}`;
    newLabel = `New ${def.label.toLowerCase()}`;
  }
  const current = flatParams(searchParams);
  const view = views.find((v) => v.id === current.view) ?? null;
  const params = parseListParams(def, searchParams, view?.definition ?? null, user.preferences.page_size);
  const { rows, count, error } = await listRecords(def, params, user.id, { pricedIn: prices?.onlyPriced ? prices.book?.id : null });
  const price = prices?.book ? { book: prices.book, byProduct: await getPrices(prices.book.id, rows.map((r) => String(r.id))) } : undefined;
  const exportQs = new URLSearchParams(current).toString();

  return (
    <div className="space-y-4">
      <RememberList />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ObjectIcon object={object} />
          <div>
            <h1 className="text-xl font-medium">{view?.name ?? defaultViewName ?? `Todas las ${def.plural.toLowerCase()}`}</h1>
            {params.credit && (
              <p className="mt-0.5 text-xs text-muted">
                {t("Negocios con participación de")} <strong className="text-ink">{users.find((u) => u.id === params.credit)?.full_name ?? "—"}</strong>
                {" "}({t("propietario o reparto de ingresos")}) · <Link href={def.path} className="link">{t("Quitar")}</Link>
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {extraActions}
          {can(user.access, def.permission, "create") && (
            <Link href={newHref} className="btn btn-primary"><Plus size={16} /> {newLabel}</Link>
          )}
        </div>
      </div>
      {notice}
      <ListToolbar
        object={object}
        fields={def.fields}
        views={views}
        currentViewId={view?.id ?? null}
        userId={user.id}
        canShare={canSystem(user.access, "customize")}
        canExport={canSystem(user.access, "export")}
        q={params.q}
        scope={params.scope}
        teamScope={TEAM_OBJECTS.includes(object as TeamObject)}
        filters={params.filters}
        columns={params.columns}
        sort={params.sort}
        users={users}
        pipelines={pipelines}
        defaultViewName={defaultViewName ?? `Todas las ${def.plural.toLowerCase()}`}
        hasOwner={def.hasOwner}
        units={def.fields.find((f) => f.name === "business_unit")?.options}
        unit={params.unit}
        exportHref={`/api/export/${object}${exportQs ? `?${exportQs}` : ""}`}
      />
      {error && <Alert tone="error">No se pudo cargar la lista: {error}</Alert>}
      <ListTable def={def} rows={rows} count={count} params={params} current={current} basePath={def.path} t={t} peek={object === "products"} price={price} />
    </div>
  );
}
