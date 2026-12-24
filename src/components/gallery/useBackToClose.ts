import { useCallback, useEffect, useRef } from "react";

/** Entradas de modales que se desmontaron porque se navegó encima de ellas. */
const abandoned = new Set<string>();

// Al volver atrás sobre una de ellas se salta: no queda un «Atrás» que no hace nada
window.addEventListener("popstate", (e) => {
  if (abandoned.has(e.state?.noaModal)) history.back();
});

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
    history.pushState({ noaModal: id }, "", window.location.hash || "#/");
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
