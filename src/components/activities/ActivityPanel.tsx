import { Composer } from "./Composer";
import { Timeline } from "./Timeline";
import type { ActivityRow } from "./data";
import type { UserOption } from "@/lib/records/data";

import { Tr } from "@/components/ui/Tr";
import { getVisitPoints } from "@/lib/delivery-points/data";

export async function ActivityPanel({
  related,
  activities,
  users,
  userId,
  canCreate,
  visitPlace,
}: {
  related: { account_id?: string | null; contact_id?: string | null; opportunity_id?: string | null; lead_id?: string | null; case_id?: string | null };
  activities: ActivityRow[];
  users: UserOption[];
  userId: string;
  canCreate: boolean;
  /** Lugar que se propone al registrar una visita desde esta ficha (el nombre de la oportunidad u obra). */
  visitPlace?: string | null;
}) {
  // Canal Distribución: si la cuenta tiene tiendas o puntos de venta, la visita dice a cuál fue.
  const points = canCreate ? await getVisitPoints(related.account_id) : [];
  return (
    <section id="actividad" className="glass scroll-mt-24">
      <div className="card-header"><h2 className="card-title"><Tr>Actividad</Tr></h2></div>
      <div className="px-4 pb-4">
        {canCreate && <Composer related={related} users={users} currentUserId={userId} points={points} visitPlace={visitPlace} />}
        <div className="mt-4 border-t border-line pt-3">
          <Timeline activities={activities} showRelated={!related.opportunity_id} />
        </div>
      </div>
    </section>
  );
}
