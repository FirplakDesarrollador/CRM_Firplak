import { describe, expect, it } from "vitest";
import { can, canSystem, type Access } from "@/lib/permissions";

describe("permissions.ts — autorización por objeto y sistema", () => {
  const adminAccess: Access = {
    isAdmin: true,
    profile: "Administrador",
    permissions: {},
  };

  const sellerAccess: Access = {
    isAdmin: false,
    profile: "Asesor Comercial",
    permissions: {
      accounts: { read: true, create: true, edit: true, delete: false },
      opportunities: { read: true, create: true, edit: true },
      system: { view_dashboards: true, export: false, activate_orders: false },
    },
  };

  it("permite cualquier acción de objeto o sistema a administradores", () => {
    expect(can(adminAccess, "orders", "delete")).toBe(true);
    expect(can(adminAccess, "accounts", "modify_all")).toBe(true);
    expect(canSystem(adminAccess, "manage_users")).toBe(true);
    expect(canSystem(adminAccess, "activate_orders")).toBe(true);
  });

  it("evalúa permisos explícitos por objeto para usuarios no administradores", () => {
    expect(can(sellerAccess, "accounts", "read")).toBe(true);
    expect(can(sellerAccess, "accounts", "delete")).toBe(false);
    expect(can(sellerAccess, "quotes", "create")).toBe(false);
  });

  it("evalúa permisos de sistema con denegación por defecto", () => {
    expect(canSystem(sellerAccess, "view_dashboards")).toBe(true);
    expect(canSystem(sellerAccess, "export")).toBe(false);
    expect(canSystem(sellerAccess, "manage_customers")).toBe(false);
  });
});
