import { CustomerRequestStrip, lastCustomerRequest } from "@/components/customers/CustomerRequestStrip";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarPlus, Pencil, Plus } from "lucide-react";
import { RecordHeader } from "@/components/records/RecordHeader";
import { ApprovalStrip } from "@/components/records/RecordLayout";
import { TerritoryHint, territoryOwners } from "@/components/territories/TerritoryHint";
import { preloadApprovals } from "@/lib/approvals/server";
import { DetailSections } from "@/components/records/DetailSections";
import { RelatedList } from "@/components/records/RelatedList";
import { CreateSiblingButton } from "@/components/accounts/UnitSibling";
import { DeleteButton } from "@/components/records/DeleteButton";
import { Tabs } from "@/components/records/Tabs";
import { MeetingsTimeline } from "@/components/meetings/MinutesView";
import { getMeetings } from "@/components/meetings/data";
import { FieldHistory } from "@/components/records/FieldHistory";
import { ActivityPanel } from "@/components/activities/ActivityPanel";
import { ActivityJump } from "@/components/activities/ActivityJump";
import { TeamCard } from "@/components/teams/TeamCard";
import { DeliveryPointsCard } from "@/components/accounts/DeliveryPointsCard";
import { DocumentsCard } from "@/components/ms365/DocumentsCard";
import { SapAccountCard } from "@/components/sap/SapCards";
import { SapAccountSales } from "@/components/sap/SapSales";
import { sapAvailable } from "@/lib/sap/data";
import { canSystem } from "@/lib/permissions";
import { getActivitiesFor } from "@/components/activities/data";
import { getObjectDef, getRecord, getRecordAccess, getUsers, untypedClient, type Row } from "@/lib/records/data";
import { can } from "@/lib/permissions";
import { formatCompactCurrency } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { getT } from "@/lib/i18n/server";
import { Alert } from "@/components/ui/Alert";

import { Tr } from "@/components/ui/Tr";
import { Val } from "@/components/ui/Val";
/**
 * Departamento con el que se mira el territorio: en un constructor nacional con lugar de entrega, el de entrega (la
 * oficina que factura puede estar en otra zona); en los demás, el de facturación. Igual que `place_and_territory`.
 */
function territoryDepartment(row: Row): string | null {
  const delivery = typeof row.shipping_state === "string" ? row.shipping_state.trim() : "";
  const national = !row.market || row.market === "Nacional";
  if (row.industry === "Canal Constructores" && national && delivery) return delivery;
  return (row.billing_state as string | null) ?? null;
}

export async function generateMetadata({ params }: PageProps<"/cuentas/[id]">): Promise<Metadata> {
  const { id } = await params;
  const row = await getRecord(await getObjectDef("accounts"), id);
  return { title: (row?.name as string) ?? "Cuenta" };
}

export default async function AccountDetailPage({ params, searchParams }: PageProps<"/cuentas/[id]">) {
  const [user, { id }, sp] = await Promise.all([requireUser(), params, searchParams]);
  const [def, contactsDef, oppsDef, quotesDef, casesDef, ordersDef] = await Promise.all([
    getObjectDef("accounts"), getObjectDef("contacts"), getObjectDef("opportunities"), getObjectDef("quotes"), getObjectDef("cases"),
    getObjectDef("orders"),
  ]);
  const row = await getRecord(def, id);
  if (!row) notFound();

  const db = await untypedClient();
  // Una sola tanda: lo de la página y, adelantado, lo que piden las franjas de la cabecera (territorio, aprobación,
  // solicitud de cliente), que si no esperarían a que esto terminara.
  preloadApprovals("accounts", id);
  if (row.industry) void territoryOwners(String(row.industry), (row.market as string | null) ?? null, (row.zone as string | null) ?? null,
    territoryDepartment(row), (row.billing_country as string | null) ?? null).catch(() => null);
  if (row.account_type !== "Cliente") void lastCustomerRequest(id).catch(() => null);
  const [access, users, activities, contacts, opps, children, quotes, cases, orders, showSap] = await Promise.all([
    getRecordAccess("accounts", row.owner_id as string | null, row.id),
    getUsers(),
    getActivitiesFor({ account_id: id }),
    db.from("contacts").select(contactsDef.select).eq("account_id", id).order("last_name").limit(50),
    db.from("opportunities").select(oppsDef.select).eq("account_id", id).order("close_date", { ascending: false }).limit(50),
    db.from("accounts").select(def.select).eq("parent_account_id", id).order("name").limit(50),
    db.from("quotes").select(quotesDef.select).eq("account_id", id).order("created_at", { ascending: false }).limit(50),
    db.from("cases").select(casesDef.select).eq("account_id", id).order("created_at", { ascending: false }).limit(50),
    db.from("orders").select(ordersDef.select).eq("account_id", id).order("order_date", { ascending: false }).limit(50),
    // SAP: solo con el permiso «Ver información de SAP» y con SAP disponible (en vivo o por el agente).
    canSystem(user.access, "view_sap") ? sapAvailable() : false,
  ]);
  const oppRows = (opps.data ?? []) as unknown as Row[];
  // La sucursal del mismo cliente en la otra unidad de negocio (Firplak / CEFI) y los contactos compartidos con esta.
  const siblingId = (row.unit_sibling_id as string | null) ?? null;
  const [siblingRes, sharedLinks] = await Promise.all([
    siblingId ? db.from("accounts").select("id, name, business_unit").eq("id", siblingId).maybeSingle() : null,
    db.from("contact_accounts").select("contact_id").eq("account_id", id),
  ]);
  const sibling = (siblingRes?.data ?? null) as { id: string; name: string; business_unit: string } | null;
  const sharedIds = ((sharedLinks.data ?? []) as { contact_id: string }[]).map((link) => link.contact_id);
  const shared = sharedIds.length ? await db.from("contacts").select(contactsDef.select).in("id", sharedIds).order("last_name") : null;
  const ownContacts = (contacts.data ?? []) as unknown as Row[];
  const contactRows = [...ownContacts, ...((shared?.data ?? []) as unknown as Row[]).filter((c) => !ownContacts.some((own) => own.id === c.id))];
  const otherUnit = row.business_unit === "CEFI" ? "Firplak" : "CEFI";
  const canCreateSibling = !siblingId && (row.owner_id === user.id || canSystem(user.access, "manage_customers"));
  // Tras un cambio de mercado: borradores con productos y oportunidades abiertas que quedaron en la moneda anterior.
  const t = await getT();
  const marketCurrency = row.market === "Internacional" ? "USD" : "COP";
  const staleQuotes = ((quotes.data ?? []) as unknown as Row[]).filter((q) => q.status === "Borrador" && q.currency !== marketCurrency);
  const staleOpps = oppRows.filter((o) => !o.is_closed && o.currency !== marketCurrency);
  const openAmount = oppRows.filter((o) => !o.is_closed).reduce((s, o) => s + Number(o.amount), 0);
  const wonAmount = oppRows.filter((o) => o.is_won).reduce((s, o) => s + Number(o.amount), 0);
  const tab = (["detalles", "reuniones", "entregas", "equipo", "documentos", "historial", ...(showSap ? ["sap" as const] : [])] as const).find((k) => k === sp.tab) ?? "relacionado";
  const owner = row.owner as { full_name?: string; email?: string } | null;
  const path = `/cuentas/${id}`;

  return (
    <div className="space-y-4">
      <RecordHeader
        def={def}
        row={row}
        title={String(row.name)}
        badges={<>{row.business_unit === "CEFI" && <span className="badge badge-accent" data-testid="unidad-cefi" title={t("Unidad de negocio: CEFI")}>CEFI</span>}{row.rating ? <span className={`badge ${row.rating === "Caliente" ? "badge-accent" : row.rating === "Templada" ? "" : "badge-info"}`}><Val>{String(row.rating)}</Val></span> : null}</>}
        primary={<a href="#actividad" className="btn btn-primary"><CalendarPlus size={15} /> <Tr>Registrar actividad</Tr></a>}
        actions={
          <>
            {can(user.access, "opportunities", "create") && (
              <Link href={`/oportunidades/nueva?account=${id}`} className="btn"><Plus size={15} /> <Tr>Oportunidad</Tr></Link>
            )}
            {can(user.access, "contacts", "create") && (
              <Link href={`/contactos/nuevo?account=${id}`} className="btn"><Plus size={15} /> <Tr>Contacto</Tr></Link>
            )}
            {canCreateSibling && (
              <CreateSiblingButton accountId={id} unit={otherUnit}
                contacts={ownContacts.map((c) => ({ id: String(c.id), name: String(c.full_name ?? ""), title: (c.title as string | null) ?? null }))} />
            )}
            {access.canEdit && <Link href={`${path}/editar`} className="btn btn-primary"><Pencil size={15} /> <Tr>Editar</Tr></Link>}
            {access.canDelete && <DeleteButton object="accounts" id={id} label={`la cuenta “${row.name}”`} />}
          </>
        }
      >
        <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-line bg-surface-2 px-4 py-2 text-xs font-semibold text-muted">
          <span><Tr>Pipeline abierto:</Tr> <span className="num text-ink">{formatCompactCurrency(openAmount)}</span></span>
          <span><Tr>Ganado histórico:</Tr> <span className="num text-success">{formatCompactCurrency(wonAmount)}</span></span>
          <span><Tr>N.º cuenta:</Tr> <span className="text-ink">{String(row.account_number)}</span></span>
        </div>
        <TerritoryHint channel={(row.industry as string | null) ?? null} market={(row.market as string | null) ?? null} zone={(row.zone as string | null) ?? null}
          department={territoryDepartment(row)} country={(row.billing_country as string | null) ?? null} ownerId={(row.owner_id as string | null) ?? null} prospect={row.account_type === "Prospecto"} />
        {siblingId && (
          <p className="border-t border-line px-4 py-2 text-sm" data-testid="sucursal-hermana">
            <Tr>{otherUnit === "CEFI" ? "Este cliente también tiene sucursal en CEFI:" : "Este cliente también tiene sucursal en Firplak:"}</Tr>{" "}
            {sibling ? <Link href={`/cuentas/${sibling.id}`} className="link font-semibold">{sibling.name}</Link> : <span className="text-muted"><Tr>la atiende otro asesor.</Tr></span>}
            {otherUnit === "CEFI" && <span className="text-muted"> · <Tr>La carpintería de obra se cotiza allá.</Tr></span>}
          </p>
        )}
        <ApprovalStrip def={def} row={row} basePath={path} />
        <CustomerRequestStrip accountId={id} accountType={(row.account_type as string | null) ?? null} canRequest={access.canEdit} managesCustomers={canSystem(user.access, "manage_customers")} />
      </RecordHeader>

      {(staleQuotes.length > 0 || staleOpps.length > 0) && (
        <Alert tone="warning">
          <p>
            {t("Esta cuenta es del mercado {mercado} ({moneda}). Revisa lo que quedó en la moneda anterior:")
              .replace("{mercado}", t(row.market === "Internacional" ? "Internacional" : "Nacional")).replace("{moneda}", marketCurrency)}{" "}
            {[
              ...staleQuotes.map((q) => <Link key={String(q.id)} href={`/cotizaciones/${q.id}`} className="link">{String(q.quote_number)}</Link>),
              ...staleOpps.map((o) => <Link key={String(o.id)} href={`/oportunidades/${o.id}`} className="link">{String(o.name)}</Link>),
            ].flatMap((el, i) => (i ? [", ", el] : [el]))}
          </p>
          <p className="mt-1 font-normal">
            {t("A los borradores con productos quítales los productos para pasarlos a la lista nueva, o crea otra cotización; las presentadas y los pedidos no cambian.")}
          </p>
        </Alert>
      )}

      <ActivityJump className="max-md:hidden" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="min-w-0 space-y-4">
          <div className="card">
            <Tabs basePath={path} active={tab} tabs={[
              { key: "relacionado", label: "Relacionado" }, { key: "reuniones", label: "Reuniones" }, { key: "entregas", label: "Tiendas y puntos de entrega" }, { key: "equipo", label: "Equipo" }, { key: "documentos", label: "Documentos" },
              ...(showSap ? [{ key: "sap", label: "SAP" }] : []),
              { key: "detalles", label: "Detalles" }, { key: "historial", label: "Historial de cambios", short: "Historial" },
            ]} />
          </div>
          {tab === "historial" ? (
            <FieldHistory object="accounts" recordId={id} />
          ) : tab === "sap" ? (
            <div className="space-y-4">
              {/* Ventas facturadas: las de la cuenta o, en una cuenta principal, la suma de sus sucursales. */}
              <SapAccountSales accountId={id} />
              <SapAccountCard cardCode={(row.sap_card_code as string | null) ?? null} />
            </div>
          ) : tab === "reuniones" ? (
            <MeetingsTimeline meetings={await getMeetings({ account_id: id })} showOpportunity />
          ) : tab === "entregas" ? (
            <DeliveryPointsCard accountId={id} canEdit={access.canEdit} />
          ) : tab === "documentos" ? (
            <DocumentsCard object="accounts" recordId={id} recordName={String(row.name)} userId={user.id} />
          ) : tab === "equipo" ? (
            <TeamCard object="accounts" recordId={id} ownerId={(row.owner_id as string | null) ?? null}
              ownerName={owner?.full_name || owner?.email || null} />
          ) : tab === "detalles" ? (
            <DetailSections def={def} row={row} />
          ) : (
            <>
              <RelatedList def={oppsDef} title="Oportunidades" rows={oppRows}
                columns={["name", "stage_id", "amount", "close_date", "owner_id"]}
                newHref={can(user.access, "opportunities", "create") ? `/oportunidades/nueva?account=${id}` : undefined} />
              <RelatedList def={contactsDef} title="Contactos" rows={contactRows}
                columns={["full_name", "title", "email", "mobile"]}
                newHref={can(user.access, "contacts", "create") ? `/contactos/nuevo?account=${id}` : undefined} />
              <RelatedList def={quotesDef} title="Cotizaciones" rows={(quotes.data ?? []) as unknown as Row[]}
                columns={["quote_number", "name", "status", "grand_total", "expiration_date"]} />
              {can(user.access, "orders", "read") && (
                <RelatedList def={ordersDef} title="Pedidos" rows={(orders.data ?? []) as unknown as Row[]}
                  columns={["order_number", "name", "status", "order_date", "requested_delivery_date", "grand_total"]}
                  newHref={can(user.access, "orders", "create") ? `/pedidos/nuevo?account=${id}` : undefined} />
              )}
              <RelatedList def={casesDef} title="Casos" rows={(cases.data ?? []) as unknown as Row[]}
                columns={["case_number", "subject", "status", "priority", "created_at"]}
                newHref={can(user.access, "cases", "create") ? `/casos/nuevo?account=${id}` : undefined} />
              {(children.data?.length ?? 0) > 0 && (
                <RelatedList def={def} title="Cuentas relacionadas" rows={(children.data ?? []) as unknown as Row[]}
                  columns={["name", "account_type", "billing_city", "owner_id"]} />
              )}
            </>
          )}
        </div>
        <ActivityPanel related={{ account_id: id }} activities={activities} users={users} userId={user.id}
          canCreate={can(user.access, "activities", "create")} />
      </div>
    </div>
  );
}
