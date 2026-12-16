import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getObjectDef, type Row } from "@/lib/records/data";
import type { Filter, ObjectKey } from "@/lib/objects";
import { matchesAll } from "@/lib/rules/evaluate";

export const APPROVAL_OBJECTS: ObjectKey[] = ["accounts", "contacts", "opportunities", "leads", "quotes", "cases", "campaigns", "products", "orders"];

type Person = { id: string; full_name: string | null } | null;
export type ApprovalRequest = {
  id: string; process_id: string | null; process_name: string; object: ObjectKey; record_id: string; record_name: string | null;
  status: "pending" | "approved" | "rejected" | "recalled"; lock_record: boolean;
  submitted_by: string | null; submitted_at: string; submit_comment: string | null;
  approver_id: string | null; decided_by: string | null; decided_at: string | null; decision_comment: string | null;
  current_step: number | null; current_step_name: string | null;
  submitter: Person; approver: Person; decider: Person;
  steps: ApprovalRequestStep[];
};
export type ApprovalRequestStep = {
  id: string; step_order: number; step_name: string; status: "pending" | "approved" | "rejected" | "skipped" | "recalled";
  decided_at: string | null; comment: string | null; approver: Person; decider: Person;
};

export const REQUEST_SELECT = [
  "*",
  "submitter:profiles!approval_requests_submitted_by_fkey(id, full_name)",
  "approver:profiles!approval_requests_approver_id_fkey(id, full_name)",
  "decider:profiles!approval_requests_decided_by_fkey(id, full_name)",
  "steps:approval_request_steps(id, step_order, step_name, status, decided_at, comment, approver:profiles!approval_request_steps_approver_id_fkey(id, full_name), decider:profiles!approval_request_steps_decided_by_fkey(id, full_name))",
].join(", ");

/** Solicitudes de aprobación de un registro, de la más reciente a la más antigua. Una lectura por petición. */
export const getRecordApprovals = cache(async (object: ObjectKey, id: string): Promise<ApprovalRequest[]> => {
  if (!APPROVAL_OBJECTS.includes(object)) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("approval_requests").select(REQUEST_SELECT)
    .eq("object", object).eq("record_id", id).order("submitted_at", { ascending: false });
  return (data ?? []) as unknown as ApprovalRequest[];
});

const activeProcesses = cache(async (object: ObjectKey) => {
  const supabase = await createClient();
  const { data } = await supabase.from("approval_processes").select("id, name, conditions")
    .eq("object", object).eq("is_active", true).order("sort_order");
  return data ?? [];
});

/** La ficha las pide junto con sus otras consultas, para que la franja de aprobación no sume otra espera. */
export function preloadApprovals(object: ObjectKey, id: string) {
  if (!APPROVAL_OBJECTS.includes(object)) return;
  void getRecordApprovals(object, id).catch(() => null);
  void activeProcesses(object).catch(() => null);
}

/** Primer proceso activo (por orden) cuyas condiciones cumple el registro. */
export async function findApplicableProcess(object: ObjectKey, row: Row, userId: string) {
  if (!APPROVAL_OBJECTS.includes(object)) return null;
  const data = await activeProcesses(object);
  if (!data.length) return null;
  const def = await getObjectDef(object);
  return data.find((p) => matchesAll(def, row, (Array.isArray(p.conditions) ? p.conditions : []) as Filter[], userId)) ?? null;
}
