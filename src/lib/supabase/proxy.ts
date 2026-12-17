import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/lib/database.types";
import { hasSupabaseEnv, supabaseAnonKey, supabaseUrl } from "@/lib/env";

// /api/mcp se autentica con su propio token; OAuth (descubrimiento, registro y tokens) es público.
// /api/ms365/sync y /api/push/dispatch usan su propio secreto (CRON_SECRET).
// La app instalable (manifest, service worker, íconos y la página sin conexión) es pública.
// /sin-conexion también: es la pantalla que muestra lo descargado en el dispositivo y no trae datos del servidor
// (los pide /api/sin-conexion/…, que sí exige sesión). Pública para que se pueda guardar y abrir sin red.
const PUBLIC_PATHS = ["/login", "/registro", "/recuperar", "/auth", "/api/mcp", "/api/oauth", "/.well-known", "/api/ms365/sync", "/api/push/dispatch",
  "/offline", "/sin-conexion", "/sw.js", "/manifest.webmanifest", "/icons"];

function isPublic(pathname: string) {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Refresca la sesión de Supabase en cada petición y protege las rutas privadas. */
export async function updateSession(request: NextRequest) {
  const started = performance.now();
  let response = NextResponse.next({ request });
  if (!hasSupabaseEnv()) return response;

  const supabase = createServerClient<Database>(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  // getClaims valida el JWT; no ejecutar código entre la creación del cliente y esta llamada.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  if (!signedIn && !isPublic(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return redirectWithCookies(url, response);
  }
  if (signedIn && (pathname === "/login" || pathname === "/registro")) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return redirectWithCookies(url, response);
  }
  // Para la medición de velocidad (PerfBeacon): cuánto tardó validar la sesión y cuántos segundos lleva encendida
  // esta instancia (pocos segundos = la petición la despertó). No lleva nada del usuario.
  response.headers.set("Server-Timing", `proxy;dur=${Math.round(performance.now() - started)}, up;dur=${Math.round(process.uptime())}`);
  return response;
}

function redirectWithCookies(url: URL, from: NextResponse) {
  const redirect = NextResponse.redirect(url);
  from.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  return redirect;
}
