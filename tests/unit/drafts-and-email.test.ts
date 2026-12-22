import { beforeEach, describe, expect, it } from "vitest";
import { clearDrafts, draftKey, readDraft, removeDraft, writeDraft } from "@/lib/drafts";
import { renderTemplate } from "@/lib/email/merge";

describe("drafts.ts — borradores locales por usuario y cierre de sesión", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearDrafts("user-a"); // desbloquea estado interno tras pruebas de logout
  });

  it("guarda, lee y elimina borradores por clave de usuario y ruta", () => {
    const key = draftKey("user-a", "/cuentas/nueva");
    writeDraft(key, { at: Date.now(), values: { name: "Obra Norte" } });
    expect(readDraft(key)?.values.name).toBe("Obra Norte");

    removeDraft(key);
    expect(readDraft(key)).toBeNull();
  });

  it("descarta borradores expirados mayores a 14 días y aísla usuarios", () => {
    const ownKey = draftKey("user-a", "/oportunidades/nueva");
    const otherKey = draftKey("user-b", "/oportunidades/nueva");
    const expiredKey = draftKey("user-a", "/casos/nuevo");

    writeDraft(ownKey, { at: Date.now(), values: { name: "Vigente" } });
    writeDraft(otherKey, { at: Date.now(), values: { name: "Otro usuario" } });
    writeDraft(expiredKey, { at: Date.now() - 15 * 24 * 60 * 60 * 1000, values: { name: "Viejo" } });

    clearDrafts("user-a");
    expect(readDraft(ownKey)?.values.name).toBe("Vigente");
    expect(readDraft(otherKey)).toBeNull();
    expect(readDraft(expiredKey)).toBeNull();
  });

  it("limpia todo y bloquea escrituras al cerrar sesión sin usuario", () => {
    const key = draftKey("user-a", "/pedidos/nuevo");
    writeDraft(key, { at: Date.now(), values: { name: "Pedido 1" } });

    clearDrafts();
    expect(readDraft(key)).toBeNull();

    writeDraft(key, { at: Date.now(), values: { name: "No debe guardarse" } });
    expect(readDraft(key)).toBeNull();
  });
});

describe("email/merge.ts — plantillas de correo", () => {
  it("reemplaza variables conocidas y deja vacías las faltantes", () => {
    const out = renderTemplate(
      "Hola {{ contacto.nombre }}, tu oferta para {{cuenta.nombre}} ({{oportunidad.valor}}) vence pronto. {{campo.inexistente}}",
      {
        "contacto.nombre": "Camila",
        "cuenta.nombre": "Constructora Sol",
        "oportunidad.valor": "$50,000,000",
      },
    );
    expect(out).toBe("Hola Camila, tu oferta para Constructora Sol ($50,000,000) vence pronto. ");
  });
});
