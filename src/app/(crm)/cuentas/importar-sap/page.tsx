import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Search } from "lucide-react";
import { Tr } from "@/components/ui/Tr";
import { SapCustomerImport } from "@/components/sap/SapCustomerImport";
import { canSystem } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { getT } from "@/lib/i18n/server";
import { searchSapCustomers } from "@/lib/sap/customer-actions";

export const metadata: Metadata = { title: "Importar clientes desde SAP" };

/** Buscar un cliente en el maestro de SAP y traerlo como cuenta (o completar la que ya existe). */
export default async function ImportSapCustomersPage({ searchParams }: PageProps<"/cuentas/importar-sap">) {
  const [user, t, sp] = await Promise.all([requireUser(), getT(), searchParams]);
  if (!canSystem(user.access, "manage_customers") && !canSystem(user.access, "customize")) redirect("/cuentas");
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q ?? "").trim();
  const found = q.length >= 3 ? await searchSapCustomers(q) : null;

  return (
    <div className="space-y-5">
      <div>
        <Link href="/cuentas" className="link inline-flex items-center gap-1 text-sm"><ArrowLeft size={14} /> <Tr>Cuentas</Tr></Link>
        <h1 className="mt-1 text-xl font-medium"><Tr>Importar clientes desde SAP</Tr></h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          <Tr>Busca el cliente por nombre, NIT o Código SAP, marca las sucursales que necesitas y el agente de SAP crea la cuenta con sus datos: NIT, canal, zona, direcciones, condición de pago y centro de costos.</Tr>
        </p>
      </div>
      <section className="card space-y-4 p-4">
        <form method="get" className="flex flex-wrap items-end gap-2" role="search">
          <div className="min-w-0 flex-1">
            <label className="label" htmlFor="sap-cliente">{t("Nombre, NIT o Código SAP")}</label>
            <input id="sap-cliente" name="q" defaultValue={q} minLength={3} maxLength={60} required className="input" placeholder={t("Ej. Constructora Ejemplo o 900123456")} />
          </div>
          <button type="submit" className="btn"><Search size={16} /> <Tr>Buscar en SAP</Tr></button>
        </form>
        {!found ? <p className="text-sm text-muted"><Tr>Escribe al menos tres letras o números para buscar.</Tr></p>
          : found.message ? <p className="text-sm text-danger">{t(found.message)}</p>
            : found.rows.length === 0 ? <p className="text-sm text-muted" data-testid="clientes-sap-vacio"><Tr>No hay clientes de SAP con ese texto. El maestro se actualiza con cada sincronización del agente.</Tr></p>
              : <SapCustomerImport key={q} rows={found.rows} truncated={found.truncated} />}
      </section>
    </div>
  );
}
