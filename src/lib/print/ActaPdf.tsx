import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDate } from "@/lib/format";
import { COMPANY } from "./documento";
// La letra Outfit y el logo se registran una sola vez, en el PDF de la cotización.
import { FONT, LOGO } from "./DocumentoPdf";

// El acta de una reunión terminada, para enviársela al cliente: quiénes estuvieron, para qué, qué se habló y
// qué quedó comprometido, con responsable y fecha. Misma hoja y mismos colores que la cotización.

export type ActaDoc = {
  subject: string;
  date: string | null;
  customer: string | null;
  opportunity: string | null;
  location: string | null;
  owner: { name: string; detail: string | null };
  objective: string;
  context: string | null;
  attendees: { name: string; title: string | null }[];
  commitments: { description: string; responsible: string; due_date: string | null; opportunity: string | null }[];
};

const NAVY = "#173650";
const SAGE = "#4c5a1f";
const INK = "#0c0f10";
const INK_500 = "#3e423b";
const LINE = "#d9d9d9";
const LINE_SOFT = "#ededed";

const s = StyleSheet.create({
  page: { paddingTop: 40, paddingHorizontal: 40, paddingBottom: 48, fontFamily: FONT, fontSize: 9.75, lineHeight: 1.45, color: INK },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", borderBottomWidth: 0.75, borderBottomColor: LINE, paddingBottom: 14 },
  logo: { width: 142.5, height: 39 },
  headerRight: { alignItems: "flex-end", maxWidth: 300 },
  label: { fontSize: 8.25, fontWeight: 500, textTransform: "uppercase", letterSpacing: 1.5, color: SAGE },
  title: { marginTop: 3, fontSize: 15, fontWeight: 300, lineHeight: 1.3, color: NAVY, textAlign: "right" },
  muted: { color: INK_500 },
  grid: { flexDirection: "row", flexWrap: "wrap", paddingTop: 12, paddingBottom: 2 },
  cell: { width: "50%", paddingRight: 18, marginBottom: 10 },
  strong: { marginTop: 4, fontSize: 12, fontWeight: 500, lineHeight: 1.35, color: NAVY },
  block: { marginTop: 4, paddingTop: 10, paddingBottom: 8, borderTopWidth: 0.75, borderTopColor: LINE },
  text: { marginTop: 4 },
  head: { flexDirection: "row", marginTop: 6, borderTopWidth: 0.75, borderBottomWidth: 0.75, borderColor: LINE, paddingVertical: 6, fontSize: 7.5, fontWeight: 500, textTransform: "uppercase", letterSpacing: 1.05, color: INK_500 },
  row: { flexDirection: "row", borderBottomWidth: 0.75, borderBottomColor: LINE_SOFT, paddingVertical: 6 },
  cNum: { width: "5%" },
  cWhat: { flex: 1, paddingRight: 8 },
  cWho: { width: "24%", paddingRight: 8 },
  cWhen: { width: "15%", textAlign: "right" },
  sign: { marginTop: 18, paddingTop: 10, borderTopWidth: 0.75, borderTopColor: LINE, flexDirection: "row" },
  half: { width: "50%", paddingRight: 18 },
  signLine: { marginTop: 22, paddingTop: 3, borderTopWidth: 0.75, borderTopColor: LINE, color: INK_500 },
  legal: { marginTop: 14, paddingTop: 8, borderTopWidth: 0.75, borderTopColor: LINE, textAlign: "center", fontSize: 7.5, lineHeight: 1.35, color: INK_500 },
  pageNumber: { position: "absolute", top: 758, left: 40, right: 40, textAlign: "right", fontSize: 7.5, color: INK_500 },
});

export function actaPdf(doc: ActaDoc) {
  return (
    <Document title={`Acta de reunión · ${doc.subject}`} author="Firplak" creator="Firplak CRM" producer="Firplak CRM" language="es-CO">
      <Page size="LETTER" style={s.page}>
        <View style={s.header}>
          <View>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- es la imagen de un PDF, no una etiqueta <img> */}
            <Image src={LOGO} style={s.logo} />
            <Text style={[s.muted, { marginTop: 6, fontSize: 8.25 }]}>{COMPANY.taxId}</Text>
          </View>
          <View style={s.headerRight}>
            <Text style={s.label}>Acta de reunión</Text>
            <Text style={s.title}>{doc.subject}</Text>
            {doc.date ? <Text style={[s.muted, { marginTop: 3 }]}>{formatDate(doc.date)}</Text> : null}
          </View>
        </View>

        <View style={s.grid}>
          <View style={s.cell}>
            <Text style={s.label}>Cliente</Text>
            <Text style={s.strong}>{doc.customer ?? "—"}</Text>
            {doc.opportunity ? <Text style={s.muted}>{doc.opportunity}</Text> : null}
          </View>
          <View style={s.cell}>
            <Text style={s.label}>Asesor comercial</Text>
            <Text style={s.strong}>{doc.owner.name}</Text>
            {doc.owner.detail ? <Text style={s.muted}>{doc.owner.detail}</Text> : null}
            {doc.location ? <Text style={s.muted}>Lugar: {doc.location}</Text> : null}
          </View>
        </View>

        {doc.attendees.length > 0 ? (
          <View style={s.block} wrap={false}>
            <Text style={s.label}>Asistentes</Text>
            {doc.attendees.map((a) => (
              <Text key={a.name} style={s.text}><Text style={{ fontWeight: 500 }}>{a.name}</Text>{a.title ? <Text style={s.muted}> · {a.title}</Text> : null}</Text>
            ))}
          </View>
        ) : null}

        <View style={s.block}>
          <Text style={s.label}>Objetivo de la reunión</Text>
          <Text style={s.text}>{doc.objective}</Text>
        </View>

        {doc.context ? (
          <View style={s.block}>
            <Text style={s.label}>Lo que se habló</Text>
            <Text style={s.text}>{doc.context}</Text>
          </View>
        ) : null}

        <View style={s.block}>
          <Text style={s.label}>Compromisos</Text>
          {doc.commitments.length === 0 ? <Text style={[s.text, s.muted]}>Esta reunión no dejó compromisos.</Text> : (
            <>
              <View style={s.head}>
                <Text style={s.cNum}>#</Text>
                <Text style={s.cWhat}>Compromiso</Text>
                <Text style={s.cWho}>Responsable</Text>
                <Text style={s.cWhen}>Fecha</Text>
              </View>
              {doc.commitments.map((c, i) => (
                <View key={i} style={s.row} wrap={false}>
                  <Text style={[s.cNum, s.muted]}>{i + 1}</Text>
                  <View style={s.cWhat}>
                    <Text>{c.description}</Text>
                    {c.opportunity ? <Text style={[s.muted, { fontSize: 8.25 }]}>{c.opportunity}</Text> : null}
                  </View>
                  <Text style={s.cWho}>{c.responsible}</Text>
                  <Text style={s.cWhen}>{c.due_date ? formatDate(c.due_date) : "—"}</Text>
                </View>
              ))}
            </>
          )}
        </View>

        <View style={s.sign} wrap={false}>
          <View style={s.half}>
            <Text style={s.label}>Por el cliente</Text>
            <Text style={s.signLine}>Nombre y firma</Text>
          </View>
          <View style={s.half}>
            <Text style={s.label}>Por Firplak</Text>
            <Text style={s.signLine}>{doc.owner.name}</Text>
          </View>
        </View>

        <View style={s.legal} wrap={false}>
          <Text>{COMPANY.address}</Text>
        </View>

        <Text style={s.pageNumber} fixed render={({ pageNumber, totalPages }) => (totalPages > 1 ? `Acta de reunión · Página ${pageNumber} de ${totalPages}` : "")} />
      </Page>
    </Document>
  );
}
