import { preloadApprovals } from "@/lib/approvals/server";
import { MeetingsTimeline } from "@/components/meetings/MinutesView";
import { getMeetings } from "@/components/meetings/data";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText, Mail, Pencil } from "lucide-react";
import { RelatedList } from "@/components/records/RelatedList";
import { RecordHeader } from "@/components/records/RecordHeader";
import { ApprovalStrip } from "@/components/records/RecordLayout";
import { DetailSections } from "@/components/records/DetailSections";
import { DeleteButton } from "@/components/records/DeleteButton";
import { Tabs } from "@/components/records/Tabs";
import { StageBadge } from "@/components/records/FieldValue";
import { FieldHistory } from "@/components/records/FieldHistory";
import { StagePath } from "@/components/opportunities/StagePath";
import { MoveToSiblingButton } from "@/components/accounts/UnitSibling";
import { ActivityPanel } from "@/components/activities/ActivityPanel";
import { ActivityJump } from "@/components/activities/ActivityJump";
import { TeamCard } from "@/components/teams/TeamCard";
import { DocumentsCard } from "@/components/ms365/DocumentsCard";
import { SplitsCard, getSplits } from "@/components/splits/SplitsCard";
import { getActivitiesFor } from "@/components/activities/data";
import { getObjectDef, getPipelines, getRecord, getRecordAccess, getUsers, untypedClient, type Row } from "@/lib/records/data";
import { createClient } from "@/lib/supabase/server";
import { can, canSystem } from "@/lib/permissions";
import { formatCurrency, relativeDays, todayISO } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";
import { makeT } from "@/lib/i18n";

import { QuotesThatCount, type CountingPart } from "@/components/quotes/QuotesThatCount";
import { Tr } from "@/components/ui/Tr";
import { Alert } from "@/components/ui/Alert";
import { Fmt } from "@/components/ui/Fmt";
export async function generateMetadata({ params }: PageProps<"/oportunidades/[id]">): Promise<Metadata> {
  const { id } = await params;
  const row = await getRecord(await getObjectDef("opportunities"), id);
  return { title: (row?.name as string) ?? "Oportunidad" };
}

export default async function OpportunityDetailPage({ params, searchParams }: PageProps<"/oportunidades/[id]">) {
  const [user, { id }, sp] = await Promise.all([requireUser(), params, searchParams]);
  const [def, quotesDef, ordersDef] = await Promise.all([getObjectDef("opportunities"), getObjectDef("quotes"), getObjectDef("orders")]);
  const row = await getRecord(def, id);
  if (!row) notFound();
  preloadApprovals("opportunities", id);

  const supabase = await createClient();
  const db = await untypedClient();
  const [access, users, pipelines, activities, history, quotesRes, ordersRes, splits, partsRes] = await Promise.all([
    getRecordAccess("opportunities", row.owner_id as string | null, row.id),
    getUsers(),
    getPipelines(),
    getActivitiesFor({ opportunity_id: id }),
    supabase
      .from("opportunity_stage_history")
      .select("id, changed_at, amount, probability, from:pipeline_stages!opportunity_stage_history_from_stage_id_fkey(name, color, category), to:pipeline_stages!opportunity_stage_history_to_stage_id_fkey(name, color, category), by:profiles!opportunity_stage_history_changed_by_fkey(full_name)")
      .eq("opportunity_id", id)
      .order("changed_at", { ascending: false }),
    db.from("quotes").select(quotesDef.select).eq("opportunity_id", id).order("created_at", { ascending: false }),
    db.from("orders").select(ordersDef.select).eq("opportunity_id", id).order("order_date", { ascending: false }),
    getSplits(id),
    // Partes ganadas que se separaron de esta oportunidad al aceptarse su cotización.
    db.from("opportunities").select(def.select).eq("parent_opportunity_id", id).order("close_date", { ascending: false }),
  ]);
  const partRows = (partsRes.data ?? []) as unknown as Row[];
  const orderRows = (ordersRes.data ?? []) as unknown as Row[];
  const quoteRows = (quotesRes.data ?? []) as unknown as Row[];
  // Ganada a mano con partes todavía abiertas: se avisa cuáles.
  const openParts = row.is_won ? quoteRows.filter((q) => !["Aceptada", "Rechazada", "Reemplazada"].includes(String(q.status))) : [];
  // Cotizaciones abiertas con contenido, en la moneda de la oportunidad: con dos o más, el asesor marca cuáles cuentan.
  const openQuotes = row.is_closed ? [] : quoteRows.filter((q) => !["Aceptada", "Rechazada", "Reemplazada"].includes(String(q.status))
    && String(q.currency) === String(row.currency) && !(q.status === "Borrador" && Number(q.net_total) === 0));
  const { data: counting } = openQuotes.length > 1
    ? await supabase.from("quote_counting").select("quote_id, choice, counts").in("quote_id", openQuotes.map((q) => String(q.id)))
    : { data: null };
  // Quién marcó por última vez cuáles cuentan (la fila la escribe la base al marcar).
  const { data: marks } = openQuotes.length > 1
    ? await supabase.from("field_history")
        .select("changed_at, by:profiles!field_history_changed_by_fkey(full_name)")
        .eq("object", "opportunities").eq("record_id", id).eq("field", "quotes_counting")
        .order("id", { ascending: false }).limit(1)
    : { data: null };
  const lastMark = marks?.[0] ? { by: (marks[0].by as { full_name: string } | null)?.full_name ?? null, at: marks[0].changed_at } : null;
  const countingParts: CountingPart[] = openQuotes.length > 1 && counting
    ? [...openQuotes].reverse().map((q) => {
        const c = counting.find((x) => x.quote_id === q.id);
        return { id: String(q.id), quote_number: (q.quote_number as string | null) ?? null, name: String(q.name ?? ""), status: String(q.status),
          net_total: Number(q.net_total), currency: String(q.currency), choice: c?.choice ?? null, counts: c?.counts ?? true };
      })
    : [];
  const stages = pipelines.find((p) => p.id === row.pipeline_id)?.stages ?? [];
  const tab = (["historial", "reuniones", "cotizaciones", "pedidos", "equipo", "documentos", "cambios"] as const).find((k) => k === sp.tab) ?? "detalles";
  const owner = row.owner as { full_name?: string; email?: string } | null;
  const path = `/oportunidades/${id}`;
  const locale = await getLocale();
  const t = makeT(locale);
  const closeIn = !row.is_closed ? relativeDays(String(row.close_date), locale) : null;
  const late = !row.is_closed && String(row.close_date) < todayISO();

  const canQuote = !row.is_closed && can(user.access, "quotes", "create");

  // Unidad de negocio equivocada: la carpintería de obra va por CEFI y lo estándar por Firplak. Si el cliente
  // tiene sucursal en la otra unidad, la oportunidad se pasa allá con sus cotizaciones.
  const { data: unitAccount } = row.account_id
    ? await db.from("accounts").select("id, name, owner_id, business_unit, unit_sibling_id").eq("id", String(row.account_id)).maybeSingle()
    : { data: null };
  const unitRow = unitAccount as { id: string; name: string; owner_id: string | null; business_unit: string; unit_sibling_id: string | null } | null;
  const { data: unitSibling } = unitRow?.unit_sibling_id
    ? await db.from("accounts").select("id, name, business_unit").eq("id", unitRow.unit_sibling_id).maybeSingle()
    : { data: null };
  const acct = unitRow ? { ...unitRow, sibling: (unitSibling ?? null) as { id: string; name: string; business_unit: string } | null } : null;
  const carpentry = row.sale_type === "Carpintería de Obra" || quoteRows.some((q) => q.sale_type === "Carpintería de Obra");
  const wrongUnit = !!acct && !row.is_closed && (acct.business_unit === "CEFI" ? !carpentry && row.sale_type === "Estándar" : carpentry);
  const targetUnit = acct?.business_unit === "CEFI" ? "Firplak" : "CEFI";
  const canMoveUnit = wrongUnit && !!acct?.sibling && orderRows.length === 0
    && (row.owner_id === user.id || acct.owner_id === user.id || canSystem(user.access, "manage_customers"));

  return (
    <div className="space-y-4">
      <RecordHeader
        def={def}
        row={row}
        title={String(row.name)}
        badges={
          <>
            <StageBadge stage={row.stage as never} />
            {splits.length > 1 && (
              <span className="badge badge-brand" title={splits.map((s) => `${s.user?.full_name ?? ""} ${Number(s.percent)} %`).join(" · ")}>
                {t("Compartida")} {splits.map((s) => Number(s.percent)).join("/")}
              </span>
            )}
            {closeIn && <span className={`badge ${late ? "badge-danger" : "badge-info"}`}>{late ? t("Cierre vencido") : `${t("Cierra:")} ${closeIn.toLowerCase()}`}</span>}
          </>
        }
        primary={canQuote
          ? <Link href={`/cotizaciones/nueva?opportunity=${id}`} className="btn btn-primary"><FileText size={15} /> <Tr>Nueva cotización</Tr></Link>
          : access.canEdit && <Link href={`${path}/editar`} className="btn btn-primary"><Pencil size={15} /> <Tr>Editar</Tr></Link>}
        actions={
          <>
            {row.contact_id ? <Link href={`/correo/nuevo?oportunidad=${id}`} className="btn"><Mail size={15} /> <Tr>Enviar correo</Tr></Link> : null}
            {canQuote && (
              <Link href={`/cotizaciones/nueva?opportunity=${id}`} className="btn solo-escritorio"><FileText size={15} /> <Tr>Nueva cotización</Tr></Link>
            )}
            {access.canEdit && <Link href={`${path}/editar`} className={`btn btn-primary ${canQuote ? "" : "solo-escritorio"}`}><Pencil size={15} /> <Tr>Editar</Tr></Link>}
            {access.canDelete && <DeleteButton object="opportunities" id={id} label={`la oportunidad “${row.name}”`} />}
          </>
        }
      >
        <StagePath opportunityId={id} stages={stages} currentStageId={String(row.stage_id)} canEdit={access.canEdit}
          lossReasons={def.fields.find((f) => f.name === "loss_reason")?.options} />
        {wrongUnit && acct && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-4 py-2 text-sm" data-testid="unidad-equivocada">
            <p className="min-w-0 flex-1 basis-64">
              <span className="font-semibold">{t(targetUnit === "CEFI" ? "La carpintería de obra se cotiza por CEFI." : "Lo estándar se cotiza por Firplak.")}</span>{" "}
              {acct.sibling
                ? orderRows.length > 0
                  ? t("Esta oportunidad ya tiene pedidos: se queda en esta sucursal.")
                  : `${t("Este cliente tiene sucursal allá:")} ${acct.sibling.name}.`
                : <>{t("Este cliente todavía no tiene sucursal allá: créala desde")} <Link href={`/cuentas/${acct.id}`} className="link">{t("la ficha de la cuenta")}</Link>.</>}
            </p>
            {canMoveUnit && acct.sibling && <MoveToSiblingButton opportunityId={id} unit={targetUnit} siblingName={acct.sibling.name} />}
          </div>
        )}
        <ApprovalStrip def={def} row={row} basePath={path} />
      </RecordHeader>

      <ActivityJump />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="min-w-0 space-y-4">
          <div className="card">
            <Tabs basePath={path} active={tab} tabs={[
              { key: "detalles", label: "Detalles" },
              { key: "cotizaciones", label: "Cotizaciones", count: quoteRows.length },
              ...(can(user.access, "orders", "read") ? [{ key: "pedidos", label: "Pedidos", count: orderRows.length }] : []),
              { key: "reuniones", label: "Reuniones" },
              { key: "equipo", label: "Equipo y reparto", short: "Equipo" },
              { key: "documentos", label: "Documentos" },
              { key: "historial", label: "Historial de etapas", short: "Etapas", count: history.data?.length ?? 0 },
              { key: "cambios", label: "Historial de cambios", short: "Cambios" },
            ]} />
          </div>
          {tab === "reuniones" ? (
            <MeetingsTimeline meetings={await getMeetings({ opportunity_id: id })} showOpportunity={false} />
          ) : tab === "cambios" ? (
            <FieldHistory object="opportunities" recordId={id} />
          ) : tab === "documentos" ? (
            <DocumentsCard object="opportunities" recordId={id} recordName={String(row.name)} userId={user.id} />
          ) : tab === "equipo" ? (
            <>
              <SplitsCard opportunityId={id} ownerId={(row.owner_id as string | null) ?? null}
                ownerName={owner?.full_name || owner?.email || null} amount={Number(row.amount) || 0} />
              <TeamCard object="opportunities" recordId={id} ownerId={(row.owner_id as string | null) ?? null}
                ownerName={owner?.full_name || owner?.email || null} />
            </>
          ) : tab === "cotizaciones" ? (
            <div className="space-y-4">
              {openParts.length > 0 && (
                <Alert tone="warning">
                  {t("La oportunidad está ganada y estas cotizaciones siguen abiertas:")}{" "}
                  {openParts.map((q) => String(q.quote_number)).join(", ")}.{" "}
                  {t("Acéptalas, recházalas o márcalas como reemplazadas.")}
                </Alert>
              )}
              <p className="px-1 text-sm text-muted">
                {t("El valor de la oportunidad es la suma de sus cotizaciones abiertas que cuentan. Con varias abiertas, tú marcas cuáles cuentan. Al aceptarse una mientras otras siguen abiertas, se separa en su propia oportunidad ganada.")}
              </p>
              {countingParts.length > 1 && (
                <QuotesThatCount key={countingParts.map((p) => p.id).join()} opportunityId={id} parts={countingParts} canEdit={access.canEdit} lastChange={lastMark} />
              )}
              <RelatedList def={quotesDef} title="Cotizaciones" rows={quoteRows}
                columns={["quote_number", "name", "status", "net_total", "grand_total", "expiration_date"]}
                newHref={!row.is_closed && can(user.access, "quotes", "create") ? `/cotizaciones/nueva?opportunity=${id}` : undefined} />
              {partRows.length > 0 && (
                <RelatedList def={def} title="Partes ganadas" rows={partRows} columns={["name", "stage_id", "amount", "close_date"]} />
              )}
            </div>
          ) : tab === "pedidos" ? (
            <RelatedList def={ordersDef} title="Pedidos" rows={orderRows}
              columns={["order_number", "name", "status", "order_date", "requested_delivery_date", "net_total"]}
              newHref={can(user.access, "orders", "create") ? `/pedidos/nuevo?opportunity=${id}` : undefined} />
          ) : tab === "historial" ? (
            <section className="card overflow-x-auto">
              <table className="table">
                <thead><tr><th><Tr>Fecha</Tr></th><th><Tr>De</Tr></th><th>A</th><th className="text-right"><Tr>Valor</Tr></th><th className="text-right"><Tr>Prob.</Tr></th><th><Tr>Por</Tr></th></tr></thead>
                <tbody>
                  {(history.data ?? []).map((h) => (
                    <tr key={h.id}>
                      <td className="whitespace-nowrap"><Fmt datetime={h.changed_at} /></td>
                      <td>{h.from ? <StageBadge stage={h.from as never} /> : <span className="text-muted"><Tr>Creación</Tr></span>}</td>
                      <td><StageBadge stage={h.to as never} /></td>
                      <td className="num text-right">{formatCurrency(h.amount)}</td>
                      <td className="num text-right">{h.probability ?? "—"}%</td>
                      <td>{h.by?.full_name ?? "Sistema"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : (
            // Valor, cierre y probabilidad ya están en la cabecera; Cerrada y Ganada, en la etapa.
            <DetailSections def={def} row={row} hide={["amount", "close_date", "probability", "is_closed", "is_won"]} />
          )}
        </div>
        <ActivityPanel
          related={{ opportunity_id: id, account_id: (row.account_id as string | null) ?? null, contact_id: (row.contact_id as string | null) ?? null }}
          activities={activities}
          users={users}
          userId={user.id}
          canCreate={can(user.access, "activities", "create")}
          visitPlace={String(row.name ?? "")}
        />
      </div>
    </div>
  );
}
