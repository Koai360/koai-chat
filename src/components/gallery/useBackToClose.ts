import { useCallback, useEffect, useRef } from "react";

/** Entradas de modales que se desmontaron porque se navegó encima de ellas. */
const abandoned = new Set<string>();

/*
 * Cada entrada lleva una posición creciente: un push descarta lo que había delante,
 * así que la nueva es mayor que todo lo que queda detrás. Comparando la de origen
 * con la de destino se sabe la dirección, aunque el recorrido salte varias. Las
 * anteriores a este módulo no tienen posición y valen 0: son las más viejas.
 */
let newest = 0;
let here = 0;
const nextPosition = () => (newest = Math.max(newest + 1, Date.now()));
const positionOf = (state: unknown) => (state as { noaPos?: number } | null)?.noaPos ?? 0;

/** Marca la entrada actual si es nueva (`navigate()` las crea sin estado). */
function stamp() {
  if (!positionOf(history.state)) {
    history.replaceState({ ...history.state, noaPos: nextPosition() }, "");
  }
  here = positionOf(history.state);
}
stamp();
window.addEventListener("noa:navigate", stamp);

// Al pisar una abandonada se sigue de largo en la misma dirección
window.addEventListener("popstate", (e) => {
  const from = here;
  here = positionOf(e.state);
  if (!abandoned.has(e.state?.noaModal)) return;
  if (from > here) history.back();
  else history.forward();
});

/**
 * Apila una entrada propia de otra capa (el modal de PIN) con su posición: sin ella, al
 * volver a una entrada abandonada que quedó debajo no se sabe de qué lado se viene.
 */
export function pushPositionedEntry(state: Record<string, unknown>) {
  here = nextPosition();
  history.pushState({ ...state, noaPos: here }, "", window.location.hash || "#/");
}

/**
 * Como `useModalBack`, con una diferencia: al desmontar solo consume su entrada
 * del historial si todavía es la actual. Si el modal se desmonta porque se navegó
 * a otra sección, un `history.back()` desharía esa navegación.
 */
export function useBackToClose(onClose: () => void): () => void {
  const entry = useRef<string | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const id = `${Date.now()}-${Math.random()}`;
    here = nextPosition();
    history.pushState({ noaModal: id, noaPos: here }, "", window.location.hash || "#/");
    entry.current = id;
    const onPop = () => {
      entry.current = null;
      onCloseRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (entry.current) {
        if (history.state?.noaModal === entry.current) history.back();
        else abandoned.add(entry.current);
      }
      entry.current = null;
    };
  }, []);

  return useCallback(() => {
    if (entry.current) history.back();
    else onCloseRef.current();
  }, []);
}
