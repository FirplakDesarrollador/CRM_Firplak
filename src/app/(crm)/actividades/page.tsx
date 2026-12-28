import type { Metadata } from "next";
import Link from "next/link";
import { ListTodo, Plus } from "lucide-react";
import { ActivityViewSwitcher } from "@/components/activities/ViewSwitcher";
import { ObjectListPage } from "@/components/records/ObjectListPage";
import { ObjectIcon } from "@/components/ui/icons";
import { ActivityItem } from "@/components/activities/ActivityItem";
import { MeetingsNow } from "@/components/meetings/MeetingsNow";
import { getMeetingsInProgress } from "@/components/meetings/data";
import { activityDate, getMyOpenActivities, getUpcomingMeetings, type ActivityRow } from "@/components/activities/data";
import { addDaysISO, todayISO } from "@/lib/format";
import { can } from "@/lib/permissions";
import { decodeFilters } from "@/lib/records/filters";
import { requireUser } from "@/lib/session";
import { getLocale } from "@/lib/i18n/server";

import { Tr } from "@/components/ui/Tr";
import { Fmt } from "@/components/ui/Fmt";
export const metadata: Metadata = { title: "Actividades" };

const weekdayFmt = (locale: "es" | "en") =>
  new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es-CO", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export default async function ActivitiesPage({ searchParams }: PageProps<"/actividades">) {
  const locale = await getLocale();
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const list = sp.vista === "lista";
  const switcher = <ActivityViewSwitcher active={list ? "lista" : "agenda"} />;

  if (list) {
    // «Pendientes» de un toque: quita las completadas y las canceladas (y se quita tocándolo otra vez).
    const filters = decodeFilters(typeof sp.f === "string" ? sp.f : "");
    const isClosed = (f: { field: string; op: string; value?: string }) => f.field === "status" && f.op === "neq" && (f.value === "completed" || f.value === "cancelled");
    const onlyPending = filters.filter(isClosed).length === 2;
    const next = onlyPending ? filters.filter((f) => !isClosed(f)) : [...filters.filter((f) => f.field !== "status"), { field: "status", op: "neq" as const, value: "completed" }, { field: "status", op: "neq" as const, value: "cancelled" }];
    const qs = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && k !== "f" && k !== "page" ? [[k, v]] : [])));
    if (next.length) qs.set("f", JSON.stringify(next));
    const pendingHref = `/actividades?${qs.toString()}`;
    return (
      <ObjectListPage object="activities" user={user} searchParams={sp} newHref="/actividades/nueva" newLabel="Nueva actividad"
        defaultViewName="Todas las actividades"
        extraActions={<>
          <Link href={pendingHref} aria-pressed={onlyPending} data-testid="solo-pendientes"
            className={`btn ${onlyPending ? "border-brand bg-brand-soft text-brand" : ""}`} title="Sin las completadas ni las canceladas">
            <ListTodo size={16} /> <Tr>Pendientes</Tr>
          </Link>
          {switcher}
        </>} />
    );
  }

  const today = todayISO();
  const [open, meetings, live] = await Promise.all([
    getMyOpenActivities(user.id, { limit: 200 }),
    getUpcomingMeetings(user.id, `${today}T00:00:00-05:00`, `${addDaysISO(today, 14)}T23:59:59-05:00`),
    getMeetingsInProgress(),
  ]);
  const tasks = open.filter((a) => a.activity_type !== "meeting");
  // Reuniones que ya pasaron y siguen abiertas: sin esto desaparecían de la agenda y había que buscarlas en la lista.
  const nowIso = new Date().toISOString();
  const pastMeetings = open.filter((a) => a.activity_type === "meeting" && a.start_at && new Date(a.start_at).toISOString() < nowIso);
  const groups: { key: string; title: string; tone?: string; items: ActivityRow[] }[] = [
    { key: "meetings", title: "Reuniones por cerrar", tone: "text-danger", items: pastMeetings },
    { key: "overdue", title: "Vencidas", tone: "text-danger", items: tasks.filter((a) => a.due_date && a.due_date < today) },
    { key: "today", title: "Hoy", items: tasks.filter((a) => a.due_date === today) },
    { key: "week", title: "Próximos 7 días", items: tasks.filter((a) => a.due_date && a.due_date > today && a.due_date <= addDaysISO(today, 7)) },
    { key: "later", title: "Más adelante", items: tasks.filter((a) => a.due_date && a.due_date > addDaysISO(today, 7)) },
    { key: "nodate", title: "Sin fecha", items: tasks.filter((a) => !a.due_date) },
  ];
  const byDay = new Map<string, ActivityRow[]>();
  meetings.forEach((m) => {
    const d = activityDate(m);
    byDay.set(d, [...(byDay.get(d) ?? []), m]);
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ObjectIcon object="activities" />
          <div>
            <h1 className="text-xl font-medium"><Tr>Mi agenda</Tr></h1>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {switcher}
          {can(user.access, "activities", "create") && <Link href="/actividades/nueva" className="btn btn-primary"><Plus size={16} /> <Tr>Nueva actividad</Tr></Link>}
        </div>
      </div>

      <MeetingsNow meetings={live} me={user.id} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="card">
          <div className="card-header"><h2 className="card-title"><Tr>Pendientes</Tr> <span className="badge">{tasks.length + pastMeetings.length}</span></h2></div>
          <div className="space-y-4 px-4 pb-4 pt-2">
            {tasks.length + pastMeetings.length === 0 && <p className="py-8 text-center text-sm text-muted"><Tr>No tienes pendientes. ¡Buen trabajo!</Tr></p>}
            {groups.filter((g) => g.items.length).map((g) => (
              <div key={g.key}>
                <h3 className={`text-[0.7rem] font-medium uppercase tracking-[0.18em] ${g.tone ?? "text-muted"}`}>{g.title} · {g.items.length}</h3>
                <ul className="divide-y divide-[var(--border)] max-md:-mx-4">{g.items.map((a) => <ActivityItem key={a.id} activity={a} openable />)}</ul>
              </div>
            ))}
          </div>
        </section>
        <section className="card">
          <div className="card-header"><h2 className="card-title"><Tr>Reuniones · próximos 14 días</Tr> <span className="badge">{meetings.length}</span></h2></div>
          <div className="space-y-4 px-4 pb-4 pt-2">
            {meetings.length === 0 && <p className="py-8 text-center text-sm text-muted"><Tr>Sin reuniones agendadas.</Tr></p>}
            {[...byDay.entries()].map(([day, items]) => (
              <div key={day}>
                <h3 className={`text-[0.7rem] font-medium uppercase tracking-[0.18em] ${day === today ? "text-brand" : "text-muted"}`}>
                  {day === today ? <><Tr>Hoy</Tr> · </> : ""}{weekdayFmt(locale).format(new Date(`${day}T00:00:00Z`))}
                </h3>
                <ul className="divide-y divide-[var(--border)] max-md:-mx-4">{items.map((a) => <ActivityItem key={a.id} activity={a} openable />)}</ul>
              </div>
            ))}
            <p className="text-xs text-muted">Hasta el <Fmt date={addDaysISO(today, 14)} />.</p>
          </div>
        </section>
      </div>
    </div>
  );
}
