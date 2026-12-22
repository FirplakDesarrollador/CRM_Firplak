"use client";

import { IntentLink } from "@/components/ui/IntentLink";
import { useOptimistic, useTransition } from "react";
import { Clock, MapPin, Store, Trash2 } from "lucide-react";
import { ACTIVITY_ICONS } from "@/components/ui/icons";
import { ACTIVITY_TYPES, PRIORITIES } from "@/lib/objects/picklists";
import { deleteActivity, setActivityStatus } from "@/lib/records/actions";
import { formatDate, formatDateTime, formatTime, relativeDays, todayISO } from "@/lib/format";
import { useLocale, useT } from "@/lib/i18n/client";
import { useConfirm } from "@/components/ui/ConfirmDialog";

export type ActivityItemData = {
  id: string;
  activity_type: string;
  subject: string;
  description: string | null;
  status: string;
  priority: string;
  due_date: string | null;
  start_at: string | null;
  end_at: string | null;
  location: string | null;
  call_result: string | null;
  focus_lines?: string[] | null;
  delivery_point?: { id: string; name: string } | null;
  duration_minutes: number | null;
  completed_at: string | null;
  created_at: string;
  email_to?: string | null;
  owner: { full_name: string; email: string } | null;
  account: { id: string; name: string } | null;
  contact: { id: string; full_name: string } | null;
  opportunity: { id: string; name: string } | null;
  lead?: { id: string; full_name: string } | null;
  case?: { id: string; subject: string } | null;
};

const TYPE_TONE: Record<string, string> = {
  task: "bg-info-soft text-info",
  call: "bg-success-soft text-success",
  meeting: "bg-accent-soft text-accent",
  visit: "bg-warning-soft text-warning",
  email: "bg-brand-soft text-brand",
  note: "bg-surface-3 text-ink-2",
};

/** `openable`: el asunto abre la ficha de la actividad y, en el celular, toda la fila es tocable (Inicio). */
export function ActivityItem({ activity, showRelated = true, canEdit = true, openable = false }: { activity: ActivityItemData; showRelated?: boolean; canEdit?: boolean; openable?: boolean }) {
  const [pending, start] = useTransition();
  const [dialog, ask] = useConfirm();
  const [status, setStatus] = useOptimistic(activity.status);
  const locale = useLocale();
  const t = useT();
  const Icon = ACTIVITY_ICONS[activity.activity_type];
  const done = status === "completed";
  const checkable = ["task", "call", "meeting"].includes(activity.activity_type);
  const overdue = !done && activity.due_date && activity.due_date < todayISO();

  const when = activity.start_at
    ? `${formatDateTime(activity.start_at, locale)}${activity.end_at ? ` – ${formatTime(activity.end_at, locale)}` : ""}`
    : activity.due_date
      ? `${formatDate(activity.due_date, locale)} · ${relativeDays(activity.due_date, locale)}`
      : done
        ? `${t("Completada")} ${formatDateTime(activity.completed_at ?? activity.created_at, locale)}`
        : formatDateTime(activity.created_at, locale);

  return (
    <li className={`group flex gap-3 py-3 ${openable ? "fila-toque max-md:px-4" : ""} ${pending ? "opacity-60" : ""}`}>
      <span className={`mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-full ${TYPE_TONE[activity.activity_type]}`}>
        {Icon && <Icon size={15} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          {checkable && canEdit && (
            <label className="toque fila-toque-sobre mt-1 flex flex-none max-md:mt-0">
            <input
              type="checkbox"
              aria-label={t(done ? "Marcar como pendiente" : "Marcar como completada")}
              className="h-4 w-4 flex-none accent-[var(--success)] max-md:h-[1.375rem] max-md:w-[1.375rem]"
              checked={done}
              onChange={(e) => {
                const next = e.target.checked ? "completed" : "pending";
                start(async () => {
                  setStatus(next);
                  await setActivityStatus(activity.id, next);
                });
              }}
            />
            </label>
          )}
          <p className={`min-w-0 flex-1 font-semibold ${done && checkable ? "text-muted line-through" : ""}`}>
            {openable ? <IntentLink href={`/actividades/${activity.id}`} className="fila-toque-enlace text-inherit no-underline hover:underline">{activity.subject}</IntentLink> : activity.subject}
          </p>
          {activity.priority === "high" && !done && <span className="badge badge-danger">{t(PRIORITIES.high)}</span>}
          {canEdit && (
            <button
              type="button"
              className="toque fila-toque-sobre text-muted opacity-0 transition hover:text-danger focus:opacity-100 group-hover:opacity-100 max-md:opacity-100"
              aria-label="Eliminar actividad"
              onClick={async () => {
                if (await ask({ title: "¿Eliminar esta actividad?", confirmLabel: "Eliminar", tone: "danger" })) start(async () => { await deleteActivity(activity.id); });
              }}
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
        <p className={`mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs ${overdue ? "font-semibold text-danger" : "text-muted"}`}>
          <span className="inline-flex items-center gap-1"><Clock size={12} /> {t(ACTIVITY_TYPES[activity.activity_type])} · {when}</span>
          {activity.delivery_point && <span className="inline-flex items-center gap-1"><Store size={12} /> {activity.delivery_point.name}</span>}
          {activity.location && <span className="inline-flex items-center gap-1"><MapPin size={12} /> {activity.location}</span>}
          {activity.owner && <span>{activity.owner.full_name || activity.owner.email}</span>}
        </p>
        {activity.call_result && <p className="mt-1 text-xs"><span className="badge">{activity.call_result}</span></p>}
        {Boolean(activity.focus_lines?.length) && <p className="mt-1 flex flex-wrap gap-1 text-xs">{activity.focus_lines!.map((line) => <span key={line} className="badge badge-brand">{line}</span>)}</p>}
        {activity.email_to && <p className="mt-1 text-xs text-muted">Para: {activity.email_to}</p>}
        {activity.description && <p className="mt-1 whitespace-pre-line text-sm text-ink-2">{activity.description}</p>}
        {showRelated && (activity.opportunity || activity.account || activity.contact || activity.lead || activity.case) && (
          <p className="fila-toque-sobre mt-1 flex w-fit flex-wrap gap-x-3 text-xs">
            {activity.lead && <IntentLink className="link" href={`/prospectos/${activity.lead.id}`}>{activity.lead.full_name}</IntentLink>}
            {activity.case && <IntentLink className="link" href={`/casos/${activity.case.id}`}>{activity.case.subject}</IntentLink>}
            {activity.opportunity && <IntentLink className="link" href={`/oportunidades/${activity.opportunity.id}`}>{activity.opportunity.name}</IntentLink>}
            {activity.account && <IntentLink className="link" href={`/cuentas/${activity.account.id}`}>{activity.account.name}</IntentLink>}
            {activity.contact && <IntentLink className="link" href={`/contactos/${activity.contact.id}`}>{activity.contact.full_name}</IntentLink>}
          </p>
        )}
      </div>
      {dialog}
    </li>
  );
}
