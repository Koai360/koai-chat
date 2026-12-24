import { useCallback, useEffect, useRef } from "react";

/**
 * Capas "cerrables con atrás" APILABLES (lienzo → diálogo).
 *
 * `useModalBack` sirve para un modal suelto: con dos anidados un solo "atrás" los cierra a
 * ambos. Aquí hay una pila y una entrada de historial por capa; "atrás" cierra solo la de
 * arriba. El historial se sincroniza en diferido, así el doble montaje de StrictMode o el
 * cambio de un diálogo por otro no generan saltos.
 */

interface Layer {
  close: () => void;
}

/** Número de capa guardado en la entrada actual (0 = no es una entrada nuestra). */
const layerAt = () => (history.state as { noaStudioLayer?: number } | null)?.noaStudioLayer ?? 0;

const stack: Layer[] = [];
// Tras recargar, la entrada actual puede ser una capa antigua: se cuenta para reutilizarla.
let depth = layerAt();
let ignorePop = false;
let scheduled = false;
let listening = false;

function sync() {
  scheduled = false;
  if (ignorePop) return; // hay un history.go en vuelo; onPop vuelve a sincronizar
  while (depth < stack.length) {
    depth++;
    history.pushState({ noaStudioLayer: depth }, "", window.location.hash || "#/");
  }
  if (depth > stack.length) {
    const extra = depth - stack.length;
    depth = stack.length;
    // Si ya se navegó a otra página, la entrada actual no es nuestra: no deshacer eso.
    if (layerAt()) {
      ignorePop = true;
      history.go(-extra);
    }
  }
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(sync, 0);
}

function onPop() {
  if (ignorePop) {
    ignorePop = false;
    schedule();
    return;
  }
  const at = layerAt();
  if (at > depth) {
    // Sin capas abiertas es navegación entre páginas: no tocarla (la entrada se reutiliza).
    if (!stack.length) {
      depth = at;
      return;
    }
    // "Adelante" hacia una capa ya cerrada: no hay qué reabrir, se vuelve donde estábamos.
    ignorePop = true;
    history.go(depth - at);
    return;
  }
  const closing = stack.slice(at, depth).reverse();
  depth = at;
  for (const layer of closing) layer.close();
}

/** Devuelve `close`: úsalo en lugar de `onClose` para los cierres manuales. */
export function useBackLayer(onClose: () => void): () => void {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!listening) {
      listening = true;
      window.addEventListener("popstate", onPop);
    }
    const layer: Layer = { close: () => onCloseRef.current() };
    stack.push(layer);
    schedule();
    return () => {
      stack.splice(stack.indexOf(layer), 1);
      schedule();
    };
  }, []);

  return useCallback(() => onCloseRef.current(), []);
}
