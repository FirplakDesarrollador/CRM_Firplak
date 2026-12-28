"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { syncActivityToMicrosoft } from "@/lib/ms365/sync";
import { untypedClient } from "./data";
import type { FormState } from "./form";
import { friendlyError } from "./persist";

// Acta de reunión: el asesor inicia la reunión, va escribiendo (se guarda solo) y al terminar nacen las tareas
// de los compromisos y, si fue presencial, la visita. Todo lo decide la base (funciones `meeting_*`).

export type MinutesDraft = {
  objective: string;
  context: string;
  in_person: boolean;
  attendees: string[];
  commitments: { description: string; due_date: string; responsible: "us" | "customer"; assignee_id: string | null; opportunity_id: string | null }[];
};

export async function startMeeting(activityId: string, _prev: FormState, _formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const db = await untypedClient();
  const { error } = await db.rpc("meeting_start", { p_activity: activityId });
  if (error) return { message: friendlyError(error.message) };
  revalidatePath("/", "layout");
  redirect(`/actividades/${activityId}/acta`);
}

export async function saveMinutesDraft(activityId: string, draft: MinutesDraft): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return { message: "Tu sesión se cerró: vuelve a ingresar." };
  const db = await untypedClient();
  const { error } = await db.rpc("meeting_save_draft", { p_activity: activityId, p_minutes: draft });
  return error ? { message: friendlyError(error.message) } : { ok: true };
}

export async function finishMeeting(activityId: string, draft: MinutesDraft): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return { message: "Tu sesión se cerró: vuelve a ingresar." };
  const db = await untypedClient();
  const { data, error } = await db.rpc("meeting_finish", { p_activity: activityId, p_minutes: draft });
  if (error) return { message: friendlyError(error.message) };
  // La reunión (ya completada) y las tareas nuevas siguen el mismo camino a Microsoft 365 que las hechas a mano.
  for (const id of [activityId, ...((data ?? []) as string[])]) await syncActivityToMicrosoft(id).catch(() => undefined);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function setCommitmentDone(commitmentId: string, done: boolean): Promise<FormState> {
  const db = await untypedClient();
  const { error } = await db.rpc("meeting_commitment_done", { p_commitment: commitmentId, p_done: done });
  if (error) return { message: friendlyError(error.message) };
  revalidatePath("/", "layout");
  return { ok: true };
}
