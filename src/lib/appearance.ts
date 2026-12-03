import { cookies } from "next/headers";
import type { createClient } from "@/lib/supabase/server";
import { DEFAULT_PREFERENCES, type Preferences } from "@/lib/session";

const YEAR = 60 * 60 * 24 * 365;

/** La app pinta el tema, el vidrio y el tamaño de la vista desde cookies, para no consultar el perfil en cada página. */
export async function setAppearanceCookies({ theme, glass, view }: Pick<Preferences, "theme" | "glass" | "view">) {
  const store = await cookies();
  store.set("fp-theme", theme, { path: "/", maxAge: YEAR, sameSite: "lax" });
  store.set("fp-glass", glass, { path: "/", maxAge: YEAR, sameSite: "lax" });
  store.set("fp-view", view, { path: "/", maxAge: YEAR, sameSite: "lax" });
}

/**
 * Al iniciar sesión, trae del perfil el tema, el vidrio y el tamaño de la vista: así se aplican en un dispositivo nuevo, y en uno
 * compartido no queda lo de la persona anterior. Si el perfil no se puede leer, el ingreso sigue igual.
 */
export async function applyProfileAppearance(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const { data, error } = await supabase.from("profiles").select("preferences").eq("id", userId).maybeSingle();
  if (error) return;
  const { theme, glass, view } = { ...DEFAULT_PREFERENCES, ...((data?.preferences ?? {}) as Partial<Preferences>) };
  await setAppearanceCookies({
    theme: theme === "light" || theme === "dark" ? theme : "system",
    glass: glass === "clear" || glass === "solid" ? glass : "medium",
    view: view === "compact" || view === "comfortable" ? view : "normal",
  });
}
