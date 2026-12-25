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

const stack: Layer[] = [];
let depth = 0;
let ignorePop = false;
let scheduled = false;
let listening = false;
/** Página (hash) sobre la que se apilaron las capas. */
let layerHash = "";
/** "", "#" y "#/" son la misma página. */
const pageOf = (hash: string) => hash.replace(/^#\/?/, "");
/**
 * Generación de las entradas vigentes. Las de una carga anterior, o las que quedaron
 * enterradas al navegar a otra página, se tratan como ajenas: ni cierran ni rebotan.
 */
let generation = `${Date.now()}-${Math.random()}`;

/** Número de capa de la entrada actual (0 = no es una entrada vigente nuestra). */
const layerAt = () => {
  const state = history.state as { noaStudioLayer?: number; noaStudioGen?: string } | null;
  return state?.noaStudioGen === generation ? (state.noaStudioLayer ?? 0) : 0;
};

function sync() {
  scheduled = false;
  if (ignorePop) return; // hay un history.go en vuelo; onPop vuelve a sincronizar
  while (depth < stack.length) {
    depth++;
    layerHash = pageOf(window.location.hash);
    history.pushState({ noaStudioLayer: depth, noaStudioGen: generation }, "", window.location.hash || "#/");
  }
  if (depth > stack.length) {
    const extra = depth - stack.length;
    depth = stack.length;
    if (layerAt()) {
      ignorePop = true;
      history.go(-extra);
    } else {
      // Ya se navegó a otra página: no deshacer eso, y dar por viejas las entradas enterradas.
      generation = `${Date.now()}-${Math.random()}`;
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
  if (stack.length && pageOf(window.location.hash) !== layerHash) {
    // Salto directo a otra página: las entradas que quedan detrás ya no cuentan.
    generation = `${Date.now()}-${Math.random()}`;
    depth = 0;
    return;
  }
  const at = layerAt();
  if (at > depth) {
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
