import type { Metadata } from "next";
import { RecordFormPage } from "@/components/records/RecordFormPage";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/lib/session";
import { addDaysISO, todayISO } from "@/lib/format";
import { CartField } from "@/components/products/Cart";

const UUID = /^[0-9a-f-]{36}$/i;

export const metadata: Metadata = { title: "Nueva cotización" };

export default async function NewQuotePage({ searchParams }: PageProps<"/cotizaciones/nueva">) {
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const defaults: Record<string, unknown> = { status: "Borrador", tax_rate: 19, shipping: 0, validity_days: 30, sale_type: "Estándar", delivery_date: addDaysISO(todayISO(), 30) };
  if (typeof sp.opportunity === "string") {
    const supabase = await createClient();
    const { data } = await supabase
      .from("opportunities")
      .select("id, name, close_date, estimated_delivery_date, project_segment, sale_type, delivery_address, delivery_city, account:accounts!opportunities_account_id_fkey(id, name, industry, market), contact:contacts!opportunities_contact_id_fkey(id, full_name)")
      .eq("id", sp.opportunity)
      .maybeSingle();
    if (data) {
      Object.assign(defaults, { opportunity_id: data.id, opportunity: data, name: `${data.name} · Cotización` });
      if (data.contact) Object.assign(defaults, { contact_id: data.contact.id, contact: data.contact });
      // La cuenta es la de la oportunidad; el segmento de obra y el tipo, los que ya tenga.
      if (data.account) Object.assign(defaults, { account_id: data.account.id, account: data.account, currency: data.account.market === "Internacional" ? "USD" : "COP" });
      Object.assign(defaults, { project_segment: data.project_segment, sale_type: data.sale_type });
      // Canal Constructores: la obra de la oportunidad es el sitio de entrega.
      if (data.delivery_address) defaults.shipping_address = data.delivery_address;
      if (data.delivery_city) defaults.delivery_city = data.delivery_city;
      // La entrega estimada parte de la que ya tenga la oportunidad; si no, de su fecha de cierre. Nunca una fecha pasada.
      const entrega = data.estimated_delivery_date ?? data.close_date;
      if (entrega && entrega >= todayISO()) defaults.delivery_date = entrega;
    }
  }
  // Desde un prospecto recién convertido para cotizarle: su cuenta y su contacto ya vienen puestos.
  if (typeof sp.cuenta === "string" && UUID.test(sp.cuenta) && !defaults.account_id) {
    const supabase = await createClient();
    const [{ data: account }, { data: contact }] = await Promise.all([
      supabase.from("accounts").select("id, name, industry, market, billing_city").eq("id", sp.cuenta).maybeSingle(),
      typeof sp.contacto === "string" && UUID.test(sp.contacto)
        ? supabase.from("contacts").select("id, full_name").eq("id", sp.contacto).eq("account_id", sp.cuenta).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    if (account) {
      Object.assign(defaults, { account_id: account.id, account, currency: account.market === "Internacional" ? "USD" : "COP", name: `${account.name} · Cotización` });
      if (contact) Object.assign(defaults, { contact_id: contact.id, contact });
      // La ciudad del prospecto quedó como la de la cuenta: es la entrega más probable.
      if (account.billing_city) defaults.delivery_city = account.billing_city;
    }
  }
  // Desde la selección de productos: el formulario avisa qué productos entran al guardar.
  return <RecordFormPage object="quotes" user={user} defaults={defaults} extra={sp.seleccion === "1" ? <CartField key="cart" /> : undefined} />;
}
