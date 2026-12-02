import type { Metadata } from "next";
import { RecordFormPage } from "@/components/records/RecordFormPage";
import { createClient } from "@/lib/supabase/server";
import { todayISO } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { CartField } from "@/components/products/Cart";

export const metadata: Metadata = { title: "Nuevo pedido" };

export default async function NewOrderPage({ searchParams }: PageProps<"/pedidos/nuevo">) {
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const defaults: Record<string, unknown> = { order_date: todayISO(), tax_rate: 19, shipping: 0, sale_type: "Estándar" };
  const supabase = await createClient();
  if (typeof sp.opportunity === "string") {
    const { data } = await supabase
      .from("opportunities")
      .select("id, name, project_segment, sale_type, delivery_address, delivery_city, account:accounts!opportunities_account_id_fkey(id, name, industry, market), contact:contacts!opportunities_contact_id_fkey(id, full_name)")
      .eq("id", sp.opportunity)
      .maybeSingle();
    if (data) {
      Object.assign(defaults, { opportunity_id: data.id, opportunity: data, name: `${data.name} · Pedido` });
      if (data.account) Object.assign(defaults, { account_id: data.account.id, account: data.account, currency: data.account.market === "Internacional" ? "USD" : "COP" });
      if (data.contact) Object.assign(defaults, { contact_id: data.contact.id, contact: data.contact });
      Object.assign(defaults, { project_segment: data.project_segment, sale_type: data.sale_type });
      // Canal Constructores: la obra de la oportunidad es el sitio de entrega.
      if (data.delivery_address) defaults.shipping_address = data.delivery_address;
      if (data.delivery_city) defaults.delivery_city = data.delivery_city;
    }
  } else if (typeof sp.account === "string") {
    const { data } = await supabase.from("accounts").select("id, name, industry, market").eq("id", sp.account).maybeSingle();
    if (data) Object.assign(defaults, { account_id: data.id, account: data, name: `${data.name} · Pedido`, currency: data.market === "Internacional" ? "USD" : "COP" });
  }
  // Desde la selección de productos («Hacer pedido»): el formulario avisa qué productos entran al guardar.
  return <RecordFormPage object="orders" user={user} defaults={defaults} extra={sp.seleccion === "1" ? <CartField key="cart" target="order" /> : undefined} />;
}
