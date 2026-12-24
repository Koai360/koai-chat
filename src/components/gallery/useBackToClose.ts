import { useCallback, useEffect, useRef } from "react";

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
      if (entry.current && history.state?.noaModal === entry.current) history.back();
      entry.current = null;
    };
  }, []);

  return useCallback(() => {
    if (entry.current) history.back();
    else onCloseRef.current();
  }, []);
}
