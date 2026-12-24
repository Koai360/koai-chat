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

const ours = () => Boolean((history.state as { noaStudioLayer?: boolean } | null)?.noaStudioLayer);

function sync() {
  scheduled = false;
  if (ignorePop) return; // hay un history.go en vuelo; onPop vuelve a sincronizar
  while (depth < stack.length) {
    history.pushState({ noaStudioLayer: true }, "", window.location.hash || "#/");
    depth++;
  }
  if (depth > stack.length) {
    const extra = depth - stack.length;
    depth = stack.length;
    // Si ya se navegó a otra página, la entrada actual no es nuestra: no deshacer eso.
    if (ours()) {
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
  const top = stack.at(-1);
  if (!top || !depth) return;
  depth--;
  top.close();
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
