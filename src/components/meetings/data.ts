import "server-only";
import { untypedClient } from "@/lib/records/data";
import { todayISO } from "@/lib/format";

// Lectura de actas de reunión. Las tablas son nuevas y se leen con el cliente sin tipos; la política de lectura
// es la de la reunión (quien ve la actividad ve su acta).

export type Commitment = {
  id: string; description: string; due_date: string | null; responsible: "us" | "customer";
  assignee: { id: string; full_name: string } | null;
  opportunity: { id: string; name: string } | null;
  task: { id: string; status: string } | null;
  done_at: string | null;
  /** Cumplido: la tarea está completada, o el cliente cumplió. */
  done: boolean;
};
export type Minutes = {
  activity_id: string; objective: string | null; context: string | null; in_person: boolean; finished_at: string | null;
  visit_activity_id: string | null;
  attendees: { id: string; full_name: string; title: string | null }[];
  commitments: Commitment[];
};
export type MeetingSummary = {
  id: string; subject: string; date: string | null; location: string | null; status: string; started_at: string | null;
  owner: { id: string; full_name: string } | null;
  opportunity: { id: string; name: string } | null;
  minutes: Minutes | null;
};

type RawCommitment = Omit<Commitment, "done"> & { activity_id: string; sort_order: number };

async function minutesFor(ids: string[]): Promise<Map<string, Minutes>> {
  const out = new Map<string, Minutes>();
  if (!ids.length) return out;
  const db = await untypedClient();
  const [minutes, attendees, commitments] = await Promise.all([
    db.from("meeting_minutes").select("activity_id, objective, context, in_person, finished_at, visit_activity_id").in("activity_id", ids),
    db.from("meeting_attendees").select("activity_id, contact:contacts(id, full_name, title)").in("activity_id", ids),
    db.from("meeting_commitments")
      .select("id, activity_id, sort_order, description, due_date, responsible, done_at, assignee:profiles(id, full_name), opportunity:opportunities(id, name), task:activities!meeting_commitments_task_activity_id_fkey(id, status)")
      .in("activity_id", ids).order("sort_order"),
  ]);
  for (const m of (minutes.data ?? []) as Omit<Minutes, "attendees" | "commitments">[]) out.set(m.activity_id, { ...m, attendees: [], commitments: [] });
  for (const a of (attendees.data ?? []) as unknown as { activity_id: string; contact: Minutes["attendees"][number] | null }[]) {
    if (a.contact) out.get(a.activity_id)?.attendees.push(a.contact);
  }
  for (const c of (commitments.data ?? []) as unknown as RawCommitment[]) {
    out.get(c.activity_id)?.commitments.push({ ...c, done: c.responsible === "customer" ? Boolean(c.done_at) : c.task?.status === "completed" });
  }
  return out;
}

export async function getMinutes(activityId: string) {
  return (await minutesFor([activityId])).get(activityId) ?? null;
}

/** Reuniones de una cuenta o de una oportunidad, de la más reciente a la más antigua, con su acta si la tienen. */
export async function getMeetings(filter: { account_id: string } | { opportunity_id: string }): Promise<MeetingSummary[]> {
  const db = await untypedClient();
  let q = db.from("activities")
    .select("id, subject, start_at, due_date, completed_at, location, status, started_at, owner:profiles!activities_owner_id_fkey(id, full_name), opportunity:opportunities!activities_opportunity_id_fkey(id, name)")
    .eq("activity_type", "meeting").neq("status", "cancelled")
    .order("start_at", { ascending: false, nullsFirst: false }).limit(100);
  q = "account_id" in filter ? q.eq("account_id", filter.account_id) : q.eq("opportunity_id", filter.opportunity_id);
  const rows = ((await q).data ?? []) as unknown as (Omit<MeetingSummary, "minutes" | "date"> & { start_at: string | null; due_date: string | null; completed_at: string | null })[];
  const minutes = await minutesFor(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, date: r.start_at ?? r.completed_at ?? r.due_date, minutes: minutes.get(r.id) ?? null }));
}

/** Reuniones en curso (iniciadas y aún pendientes) que la persona puede ver. Las de más de 12 horas no cuentan: quedaron sin terminar. */
export async function getMeetingsInProgress() {
  const db = await untypedClient();
  const since = new Date(Date.now() - 12 * 3600_000).toISOString();
  const { data } = await db.from("activities")
    .select("id, subject, started_at, location, owner_id, owner:profiles!activities_owner_id_fkey(id, full_name), account:accounts!activities_account_id_fkey(id, name), opportunity:opportunities!activities_opportunity_id_fkey(id, name)")
    .eq("activity_type", "meeting").eq("status", "pending").gte("started_at", since).order("started_at");
  return (data ?? []) as unknown as {
    id: string; subject: string; started_at: string; location: string | null; owner_id: string | null;
    owner: { id: string; full_name: string } | null; account: { id: string; name: string } | null; opportunity: { id: string; name: string } | null;
  }[];
}

/** Mis reuniones pendientes de hoy (hora de Colombia) y la que tenga en curso: las usa el botón flotante «Iniciar reunión». */
export async function getMyMeetingsToday(userId: string) {
  const db = await untypedClient();
  const today = todayISO();
  const since = new Date(Date.now() - 12 * 3600_000).toISOString();
  const { data } = await db.from("activities")
    .select("id, subject, start_at, started_at, account:accounts!activities_account_id_fkey(name)")
    .eq("owner_id", userId).eq("activity_type", "meeting").eq("status", "pending")
    .or(`and(start_at.gte.${today}T00:00:00-05:00,start_at.lte.${today}T23:59:59-05:00),started_at.gte.${since}`)
    .order("start_at", { nullsFirst: true }).limit(20);
  return ((data ?? []) as unknown as { id: string; subject: string; start_at: string | null; started_at: string | null; account: { name: string } | null }[])
    .map((m) => ({ id: m.id, subject: m.subject, start_at: m.start_at, started_at: m.started_at, account: m.account?.name ?? null }));
}
