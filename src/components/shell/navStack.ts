// Lleva la cuenta de las pantallas abiertas en esta pestaña, para que un formulario no quede «detrás» de la ficha
// después de guardar o cancelar: sin esto, el gesto de volver regresaba al formulario ya cerrado en vez de a la lista.
// El navegador no deja leer su historial; se sigue aquí lo que la app va apilando (pushState), cambiando
// (replaceState) y deshaciendo (popstate).
let stack: string[] = [];
let index = 0;
let installed = false;

const here = () => window.location.pathname + window.location.search;
const pathOf = (url: string) => url.split("?")[0];
function resolve(url: string | URL | null | undefined) {
  if (!url) return here();
  const u = new URL(String(url), window.location.href);
  return u.pathname + u.search;
}

/** Empieza a seguir el historial. Se llama una vez al montar el CRM. */
export function installNavStack() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  stack = [here()];
  index = 0;
  const push = window.history.pushState.bind(window.history);
  const replace = window.history.replaceState.bind(window.history);
  window.history.pushState = (data, unused, url) => {
    push(data, unused, url);
    index += 1;
    stack.length = index;
    stack[index] = resolve(url);
  };
  window.history.replaceState = (data, unused, url) => {
    replace(data, unused, url);
    stack[index] = resolve(url);
  };
  window.addEventListener("popstate", () => {
    const url = here();
    if (index > 0 && stack[index - 1] === url) index -= 1;
    else if (stack[index + 1] === url) index += 1;
    else {
      // Salto de varios pasos o historial que no se siguió: se empieza de nuevo desde aquí.
      stack = [url];
      index = 0;
    }
  });
}

/** Hay una pantalla de la app detrás de esta (se puede volver sin salir del CRM). */
export const hasPrevious = () => installed && index > 0;

/** La pantalla de atrás es la misma que esta (queda repetida tras guardar desde «Editar»). */
export const previousIsSame = () => installed && index > 0 && pathOf(stack[index - 1]) === pathOf(stack[index]);
