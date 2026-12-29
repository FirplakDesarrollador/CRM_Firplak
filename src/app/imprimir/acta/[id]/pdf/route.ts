import { renderToBuffer } from "@react-pdf/renderer";
import { actaPdf } from "@/lib/print/ActaPdf";
import { printPdfName } from "@/lib/print/documento";
import { getMinutes } from "@/components/meetings/data";
import { untypedClient } from "@/lib/records/data";
import { getCurrentUser } from "@/lib/session";

/**
 * El acta de una reunión terminada como archivo PDF, para enviársela al cliente. Exige sesión y lee con los
 * permisos del usuario (quien ve la reunión ve su acta); no se guarda en caché porque trae datos del cliente.
 * «Lo que se habló» solo va si el asesor lo pidió (`?contexto=1`): puede traer notas internas.
 */
export async function GET(request: Request, ctx: RouteContext<"/imprimir/acta/[id]/pdf">) {
  const [{ id }, user] = await Promise.all([ctx.params, getCurrentUser()]);
  if (!user) return Response.json({ error: "No autenticado" }, { status: 401 });
  const db = await untypedClient();
  const [{ data }, minutes] = await Promise.all([
    db.from("activities")
      .select("subject, activity_type, start_at, started_at, completed_at, location, owner:profiles!activities_owner_id_fkey(full_name, title, email), account:accounts!activities_account_id_fkey(name), opportunity:opportunities!activities_opportunity_id_fkey(name)")
      .eq("id", id).maybeSingle(),
    getMinutes(id),
  ]);
  const meeting = data as unknown as {
    subject: string; activity_type: string; start_at: string | null; started_at: string | null; completed_at: string | null; location: string | null;
    owner: { full_name: string; title: string | null; email: string | null } | null; account: { name: string } | null; opportunity: { name: string } | null;
  } | null;
  if (!meeting || meeting.activity_type !== "meeting" || !minutes?.finished_at) return Response.json({ error: "Acta no encontrada" }, { status: 404 });

  const date = meeting.start_at ?? meeting.started_at ?? meeting.completed_at;
  const pdf = await renderToBuffer(actaPdf({
    subject: meeting.subject,
    date,
    customer: meeting.account?.name ?? null,
    opportunity: meeting.opportunity?.name ?? null,
    location: meeting.location,
    owner: { name: meeting.owner?.full_name ?? "Firplak", detail: [meeting.owner?.title, meeting.owner?.email].filter(Boolean).join(" · ") || null },
    objective: minutes.objective ?? "",
    context: new URL(request.url).searchParams.get("contexto") === "1" ? minutes.context : null,
    attendees: minutes.attendees.map((a) => ({ name: a.full_name, title: a.title })),
    commitments: minutes.commitments.map((c) => ({
      description: c.description,
      responsible: c.responsible === "customer" ? meeting.account?.name ?? "El cliente" : c.assignee?.full_name ?? meeting.owner?.full_name ?? "Firplak",
      due_date: c.due_date,
      opportunity: c.opportunity?.name ?? null,
    })),
  }));
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${printPdfName(`Acta-${meeting.account?.name ?? meeting.subject}-${(date ?? "").slice(0, 10)}`, "acta")}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
