/**
 * Hash routing minimal — sin React Router (overkill para 4 surfaces).
 *
 * Rutas reconocidas:
 *   #/                     → chat empty
 *   #/c/{id}               → chat conversación
 *   #/galeria              → galería
 *   #/creacion-imagenes    → creación de imágenes (lienzo)
 *   #/historial            → historial
 *   #/config              → settings root
 *   #/config/{tab}        → settings tab específica (memoria/kb/voz/...)
 */

export type Route =
  | { kind: "chat"; conversationId?: string }
  | { kind: "galeria" }
  | { kind: "creacion-imagenes" }
  | { kind: "historial" }
  | { kind: "bandeja" }
  | { kind: "config"; tab?: string };

export function parseHash(hash: string): Route {
  const clean = hash.replace(/^#\/?/, "");
  const [head, ...rest] = clean.split("/");

  if (!head || head === "") return { kind: "chat" };

  if (head === "c" && rest[0]) {
    return { kind: "chat", conversationId: rest[0] };
  }

  if (head === "galeria") return { kind: "galeria" };
  if (head === "creacion-imagenes") return { kind: "creacion-imagenes" };
  if (head === "historial") return { kind: "historial" };
  if (head === "bandeja") return { kind: "bandeja" };

  if (head === "config") {
    return { kind: "config", tab: rest[0] };
  }

  return { kind: "chat" };
}

export function routeToHash(route: Route): string {
  switch (route.kind) {
    case "chat":
      return route.conversationId ? `#/c/${route.conversationId}` : "#/";
    case "galeria":
      return "#/galeria";
    case "creacion-imagenes":
      return "#/creacion-imagenes";
    case "historial":
      return "#/historial";
    case "bandeja":
      return "#/bandeja";
    case "config":
      return route.tab ? `#/config/${route.tab}` : "#/config";
  }
}

export function navigate(route: Route): void {
  const hash = routeToHash(route);
  if (window.location.hash === hash) return;
  // S161: en PWA standalone iOS, asignar location.hash cuenta como
  // "navegación" y RESETEA el permiso de micrófono de la sesión (WebKit
  // bug 215884, sin fix) → el mic re-pedía permiso tras cada cambio de
  // conversación. pushState actualiza la URL SIN navegar → el permiso
  // otorgado se conserva durante toda la sesión. pushState no emite
  // hashchange, así que avisamos con un evento propio (useRoute escucha
  // hashchange + popstate + noa:navigate).
  // `noaFrom` dice qué hay justo detrás de esta entrada (ver `goBackTo`).
  history.pushState({ noaFrom: window.location.hash }, "", hash);
  window.dispatchEvent(new Event("noa:navigate"));
}

/**
 * «Volver»: si el destino es la entrada anterior se retrocede; si no (se entró desde otra
 * sección o por enlace directo) se reemplaza la entrada actual. Así «atrás» nunca rebota.
 */
export function goBackTo(route: Route): void {
  const hash = routeToHash(route);
  const from = (history.state as { noaFrom?: string } | null)?.noaFrom;
  if (from !== undefined && routeToHash(parseHash(from)) === hash) {
    history.back();
    return;
  }
  history.replaceState(history.state, "", hash);
  window.dispatchEvent(new Event("noa:navigate"));
}
