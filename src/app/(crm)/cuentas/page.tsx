import type { Metadata } from "next";
import { ObjectListPage } from "@/components/records/ObjectListPage";
import Link from "next/link";
import { Download } from "lucide-react";
import { Tr } from "@/components/ui/Tr";
import { canSystem } from "@/lib/permissions";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Cuentas" };

export default async function AccountsPage({ searchParams }: PageProps<"/cuentas">) {
  const user = await requireUser();
  return (
    <ObjectListPage object="accounts" user={user} searchParams={await searchParams} newHref="/cuentas/nueva" newLabel="Nueva cuenta"
      extraActions={canSystem(user.access, "manage_customers") || canSystem(user.access, "customize")
        ? <Link href="/cuentas/importar-sap" className="btn"><Download size={16} /> <Tr>Importar desde SAP</Tr></Link> : null} />
  );
}
