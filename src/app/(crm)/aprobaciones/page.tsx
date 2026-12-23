import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Undo2, XCircle } from "lucide-react";
import { ActionForm } from "@/components/ui/ActionForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { ObjectIcon } from "@/components/ui/icons";
import { Fmt } from "@/components/ui/Fmt";
import { Tr } from "@/components/ui/Tr";
import { APPROVAL_STATUS } from "@/components/approvals/ApprovalHistory";
import { createClient } from "@/lib/supabase/server";
import { OBJECTS } from "@/lib/objects";
import { canSystem } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { getT } from "@/lib/i18n/server";
import { decideApproval, recallApproval } from "@/lib/approvals/actions";
import { resolveCustomerRequest } from "@/lib/customers/actions";
import { REQUEST_SELECT, type ApprovalRequest } from "@/lib/approvals/server";

export const metadata: Metadata = { title: "Aprobaciones" };

const recordHref = (r: ApprovalRequest) => `${OBJECTS[r.object]?.path ?? ""}/${r.record_id}`;

export default async function ApprovalsPage() {
  const [user, t] = await Promise.all([requireUser(), getT()]);
  const isAdmin = canSystem(user.access, "manage_users");
  const supabase = await createClient();
  const [{ data: mine }, { data: sent }, { data: others }] = await Promise.all([
    supabase.from("approval_requests").select(REQUEST_SELECT).eq("approver_id", user.id).eq("status", "pending").order("submitted_at"),
    supabase.from("approval_requests").select(REQUEST_SELECT).eq("submitted_by", user.id).order("submitted_at", { ascending: false }).limit(30),
    isAdmin
      ? supabase.from("approval_requests").select(REQUEST_SELECT).eq("status", "pending").neq("approver_id", user.id).order("submitted_at")
      : Promise.resolve({ data: [] }),
  ]);
  // Solicitudes de creación de cliente: las atiende quien maneja los clientes.
  const managesCustomers = canSystem(user.access, "manage_customers");
  const { data: customerRows } = managesCustomers ? await supabase.rpc("customer_requests_pending") : { data: [] };
  const customerRequests = (customerRows ?? []).map((r) => ({ ...r, duplicates: (r.duplicates ?? []) as { id: string; name: string; type: string | null; sap: string | null; tax_id: string | null }[] }));
  // Unidad de negocio que pidió el asesor para cada cuenta (Firplak o CEFI).
  const { data: unitRows } = customerRequests.length
    ? await supabase.from("accounts").select("id, business_unit").in("id", customerRequests.map((r) => r.account_id))
    : { data: [] };
  const unitOf = new Map((unitRows ?? []).map((a) => [a.id, a.business_unit]));
  const toDecide = (mine ?? []) as unknown as ApprovalRequest[];
  const mySent = (sent ?? []) as unknown as ApprovalRequest[];
  const adminQueue = (others ?? []) as unknown as ApprovalRequest[];

  const recordCell = (r: ApprovalRequest) => (
    <div className="flex min-w-0 items-center gap-2.5">
      <ObjectIcon object={r.object} size={14} />
      <div className="min-w-0">
        <Link href={recordHref(r)} className="link font-medium">{r.record_name ?? t("Registro")}</Link>
        <p className="text-xs text-muted">
          {t(OBJECTS[r.object]?.label ?? r.object)} · {r.process_name}
          {r.status === "pending" && r.current_step_name ? ` · ${t("Paso")} ${r.current_step}: ${r.current_step_name}` : ""}
        </p>
      </div>
    </div>
  );

  const decisionList = (list: ApprovalRequest[], empty: string) => (
    list.length === 0 ? <p className="px-5 py-6 text-sm text-muted"><Tr>{empty}</Tr></p> : (
      <ul className="divide-y divide-[var(--line)]">
        {list.map((r) => (
          <li key={r.id} className="grid gap-3 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
            <div className="min-w-0 space-y-1">
              {recordCell(r)}
              <p className="text-xs text-muted">
                <Tr>Enviada por</Tr> {r.submitter?.full_name ?? "—"} · <Fmt datetime={r.submitted_at} />
                {r.approver_id !== user.id && <> · <Tr>Aprobador:</Tr> {r.approver?.full_name ?? "—"}</>}
              </p>
              {r.submit_comment && <p className="text-sm">“{r.submit_comment}”</p>}
            </div>
            <ActionForm action={decideApproval.bind(null, r.id, "/aprobaciones")} className="flex flex-wrap items-end gap-2">
              <input name="comment" className="input min-w-[10rem] flex-1" aria-label={t("Comentario")} placeholder={t("Comentario (obligatorio para rechazar)")} />
              <SubmitButton name="decision" value="approve" className="btn btn-primary btn-sm"><CheckCircle2 size={14} /> <Tr>Aprobar</Tr></SubmitButton>
              <SubmitButton name="decision" value="reject" className="btn btn-danger btn-sm"><XCircle size={14} /> <Tr>Rechazar</Tr></SubmitButton>
            </ActionForm>
          </li>
        ))}
      </ul>
    )
  );

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <ObjectIcon object="approvals" size={20} />
        <div>
          <h1 className="text-xl font-medium"><Tr>Bandeja de aprobaciones</Tr></h1>
        </div>
      </div>

      {managesCustomers && (
        <section id="clientes" className="glass scroll-mt-24 overflow-hidden" aria-label={t("Solicitudes de creación de cliente")}>
          <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3">
            <h2 className="card-title"><Tr>Solicitudes de creación de cliente</Tr></h2>
            <span className={`badge ${customerRequests.length ? "badge-warning" : ""}`}>{customerRequests.length}</span>
          </div>
          {customerRequests.length === 0 ? <p className="px-5 py-6 text-sm text-muted"><Tr>No hay cuentas esperando pasar a Cliente.</Tr></p> : (
            <ul className="divide-y divide-[var(--line)]">
              {customerRequests.map((r) => (
                <li key={r.id} className="grid gap-3 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]" data-testid="solicitud-de-cliente">
                  <div className="min-w-0 space-y-1">
                    <Link href={`/cuentas/${r.account_id}`} className="link font-medium">{r.account_name}</Link>
                    <p className="text-xs text-muted">
                      {[r.tax_id ? `NIT ${r.tax_id}` : t("Sin NIT"), r.market, r.channel, r.city].filter(Boolean).join(" · ")}
                    </p>
                    <p className="text-xs text-muted"><Tr>Pedida por</Tr> {r.requested_by_name ?? "—"} · <Fmt datetime={r.requested_at} /> · <Tr>Propietario:</Tr> {r.owner_name ?? "—"}</p>
                    <p className="text-xs" data-testid="unidad-pedida">
                      <Tr>Unidad de negocio pedida:</Tr> <span className={`badge ${unitOf.get(r.account_id) === "CEFI" ? "badge-accent" : ""}`}>{unitOf.get(r.account_id) ?? "Firplak"}</span>
                      {unitOf.get(r.account_id) === "CEFI" && <span className="text-muted"> · <Tr>enlázala con la sucursal de centro de costos GV-CEFI1</Tr></span>}
                    </p>
                    {r.note && <p className="text-sm">“{r.note}”</p>}
                    {r.out_of_territory && (
                      <p className="text-sm text-danger" data-testid="fuera-de-territorio">
                        <Tr>Queda fuera del territorio de su propietario.</Tr>{" "}
                        {r.territory_owner_names
                          ? <><Tr>Según los territorios le corresponde a</Tr> {r.territory_owner_names}: <Tr>reasígnala al pasarla a Cliente.</Tr></>
                          : <Tr>Ningún asesor tiene ese territorio: define quién la atiende.</Tr>}
                      </p>
                    )}
                    {r.duplicates.length > 0 && (
                      <p className="text-sm text-danger" data-testid="posibles-duplicados">
                        <Tr>Podría ser la misma cuenta (mismo NIT o mismo nombre):</Tr>{" "}
                        {r.duplicates.map((d, i) => (
                          <span key={d.id}>{i ? ", " : ""}<Link href={`/cuentas/${d.id}`} className="link">{d.name}</Link> ({[d.type, d.sap].filter(Boolean).join(" · ")})</span>
                        ))}
                      </p>
                    )}
                  </div>
                  <ActionForm action={resolveCustomerRequest.bind(null, r.id)} className="grid gap-2 sm:grid-cols-2">
                    <input name="sap_card_code" className="input" defaultValue={r.sap_card_code ?? ""} aria-label={`${t("Código SAP")} · ${r.account_name}`} placeholder={t("Código SAP (para aprobar)")} />
                    <input name="note" className="input" aria-label={`${t("Comentario")} · ${r.account_name}`} placeholder={t("Motivo (para rechazar)")} />
                    <label className="flex items-center gap-2 text-xs text-muted sm:col-span-2">
                      <input type="checkbox" name="confirm_unit" className="accent-[var(--brand)]" />
                      <Tr>Confirmo el cambio de unidad si la sucursal de SAP es de otra (queda la de SAP)</Tr>
                    </label>
                    <SubmitButton name="decision" value="approve" className="btn btn-primary btn-sm"><CheckCircle2 size={14} /> <Tr>Pasar a Cliente</Tr></SubmitButton>
                    <SubmitButton name="decision" value="reject" className="btn btn-danger btn-sm"><XCircle size={14} /> <Tr>Rechazar</Tr></SubmitButton>
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="glass overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3">
          <h2 className="card-title"><Tr>Pendientes de mi aprobación</Tr></h2>
          <span className={`badge ${toDecide.length ? "badge-warning" : ""}`}>{toDecide.length}</span>
        </div>
        {decisionList(toDecide, "No tienes solicitudes por aprobar.")}
      </section>

      {isAdmin && adminQueue.length > 0 && (
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3">
            <h2 className="card-title"><Tr>Otras solicitudes pendientes</Tr></h2>
            <span className="text-xs text-muted"><Tr>Como administración puedes decidir por el aprobador.</Tr></span>
          </div>
          {decisionList(adminQueue, "")}
        </section>
      )}

      <section className="card overflow-hidden">
        <div className="border-b border-line px-5 py-3">
          <h2 className="card-title"><Tr>Mis solicitudes</Tr></h2>
        </div>
        {mySent.length === 0 ? <p className="px-5 py-6 text-sm text-muted"><Tr>Aún no has enviado registros a aprobación.</Tr></p> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th><Tr>Registro</Tr></th>
                  <th><Tr>Estado</Tr></th>
                  <th><Tr>Enviada</Tr></th>
                  <th><Tr>Aprobador</Tr></th>
                  <th><Tr>Respuesta</Tr></th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {mySent.map((r) => (
                  <tr key={r.id}>
                    <td>{recordCell(r)}</td>
                    <td><span className={`badge ${APPROVAL_STATUS[r.status].badge}`}><Tr>{APPROVAL_STATUS[r.status].label}</Tr></span></td>
                    <td className="whitespace-nowrap"><Fmt datetime={r.submitted_at} /></td>
                    <td>{r.approver?.full_name ?? "—"}</td>
                    <td className="text-sm">
                      {r.decided_at && r.status !== "recalled" ? <><Fmt datetime={r.decided_at} />{r.decision_comment && <span className="block text-muted">“{r.decision_comment}”</span>}</> : "—"}
                    </td>
                    <td className="text-right">
                      {r.status === "pending" && (
                        <ActionForm action={recallApproval.bind(null, r.id, "/aprobaciones")} className="flex flex-col items-end">
                          <SubmitButton className="btn btn-ghost btn-sm" pendingText="Retirando…"><Undo2 size={14} /> <Tr>Retirar</Tr></SubmitButton>
                        </ActionForm>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
