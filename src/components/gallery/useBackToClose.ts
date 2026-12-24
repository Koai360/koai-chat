import { useCallback, useEffect, useRef } from "react";

/**
 * Entradas de modales que se desmontaron porque se navegó encima de ellas, y de
 * qué lado de cada una está el usuario.
 */
const abandoned = new Map<string, "after" | "before">();

// Al pisar una se sigue de largo, hacia atrás o hacia adelante según de dónde se viene
window.addEventListener("popstate", (e) => {
  const id = e.state?.noaModal;
  const side = abandoned.get(id);
  if (!side) return;
  abandoned.set(id, side === "after" ? "before" : "after");
  if (side === "after") history.back();
  else history.forward();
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
        else abandoned.set(entry.current, "after");
      }
      entry.current = null;
    };
  }, []);

  return useCallback(() => {
    if (entry.current) history.back();
    else onCloseRef.current();
  }, []);
}
