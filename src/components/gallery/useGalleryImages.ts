import { useCallback, useEffect, useRef, useState } from "react";
import { fetchRatingsMap, listImages } from "@/lib/api";
import type { GalleryImage } from "./types";
import type { Ratings } from "./imageMeta";

export type GalleryView = "all" | "private";

const merge = (prev: GalleryImage[], next: GalleryImage[]) => {
  const known = new Set(prev.map((i) => i.id));
  return [...prev, ...next.filter((i) => !known.has(i.id))];
};

/**
 * Carga paginada de la galería. Cada cambio de vista abre una generación nueva:
 * una respuesta vieja (o privada, tras bloquear) nunca entra en la vista actual.
 */
export function useGalleryImages(view: GalleryView) {
  const [state, setState] = useState<{
    view: GalleryView;
    items: GalleryImage[];
    cursor: string | null;
    loading: boolean;
    loadError: boolean;
    pageError: boolean;
  }>({ view, items: [], cursor: null, loading: true, loadError: false, pageError: false });
  const [ratings, setRatings] = useState<Ratings>({});
  const [loadingAll, setLoadingAll] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const busy = useRef(false);
  const cursorRef = useRef<string | null>(null);
  const failed = useRef(false);
  const refreshed = useRef<{ gen: number; items: GalleryImage[]; cursor: string | null } | null>(
    null,
  );
  // Lo ya quitado de una vista no vuelve por una respuesta que se pidió antes
  const removed = useRef(new Set<string>());
  const present = useCallback(
    (from: GalleryView, list: GalleryImage[]) =>
      list.filter((i) => !removed.current.has(`${from}:${i.id}`)),
    [],
  );
  const [ratingsError, setRatingsError] = useState(false);
  const [ratingsAttempt, setRatingsAttempt] = useState(0);

  const reload = useCallback(() => {
    setState((s) => ({ ...s, items: [], loading: true, loadError: false }));
    setAttempt((n) => n + 1);
  }, []);

  const loadMore = useCallback(
    async (limit = 24): Promise<boolean> => {
      const before = cursorRef.current;
      if (busy.current || !before) return false;
      const gen = generation.current;
      busy.current = true;
      setState((s) => ({ ...s, loading: true, pageError: false }));
      let ok = false;
      try {
        const page = await listImages({ limit, before, hidden: view === "private" });
        if (gen !== generation.current) return false;
        cursorRef.current = page.next_cursor || null;
        setState((s) => ({
          ...s,
          items: merge(s.items, present(view, page.items)),
          cursor: cursorRef.current,
          loading: false,
        }));
        ok = true;
      } catch (err) {
        console.warn("[Gallery] page failed", err);
        if (gen !== generation.current) return false;
        setState((s) => ({ ...s, loading: false, pageError: true }));
      }
      busy.current = false;
      return ok;
    },
    [view, present],
  );

  /** Trae todo lo que falta: buscar y filtrar trabajan sobre lo cargado. */
  const loadAll = useCallback(async () => {
    const gen = generation.current;
    setLoadingAll(true);
    while (gen === generation.current && cursorRef.current) {
      if (!(await loadMore(100))) break;
    }
    if (gen === generation.current) setLoadingAll(false);
  }, [loadMore]);

  // Primera página de la vista. Hasta que responde manda `stale`.
  useEffect(() => {
    const token = generation;
    const gen = ++token.current;
    busy.current = true;
    cursorRef.current = null;
    const settle = (items: GalleryImage[], cursor: string | null, loadError: boolean) => {
      if (gen !== token.current) return;
      // Un refresco pudo llegar antes: sus imágenes no se pierden, falle o no esta carga
      const early = refreshed.current?.gen === gen ? refreshed.current : null;
      if (early) {
        items = loadError ? early.items : merge(early.items, items);
        if (loadError) cursor = early.cursor;
        loadError = false;
        items = present(view, items);
      }
      cursorRef.current = cursor;
      failed.current = loadError;
      busy.current = false;
      setLoadingAll(false);
      setState({ view, items, cursor, loading: false, loadError, pageError: false });
    };
    listImages({ limit: 24, hidden: view === "private" }).then(
      (page) => settle(present(view, page.items), page.next_cursor || null, false),
      (err) => {
        console.warn("[Gallery] load failed", err);
        settle([], null, true);
      },
    );
    return () => {
      token.current++;
    };
  }, [view, attempt, present]);

  useEffect(() => {
    fetchRatingsMap().then(
      (map) => {
        setRatings(map);
        setRatingsError(false);
      },
      () => setRatingsError(true),
    );
  }, [ratingsAttempt]);

  // Imagen nueva generada en el chat (S136): el backend tarda 1-3 s en persistirla.
  useEffect(() => {
    if (view !== "all") return;
    let timer: number | undefined;
    const handler = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const gen = generation.current;
        try {
          const page = await listImages({ limit: 24 });
          if (gen !== generation.current) return;
          const items = present("all", page.items);
          refreshed.current = { gen, items, cursor: page.next_cursor || null };
          // Si la primera carga había fallado, este refresco la recupera entera
          if (failed.current) {
            failed.current = false;
            const cursor = page.next_cursor || null;
            cursorRef.current = cursor;
            setState({ view: "all", items, cursor, loading: false, loadError: false, pageError: false });
          } else {
            setState((s) => (s.view === "all" ? { ...s, items: merge(items, s.items) } : s));
          }
        } catch (err) {
          console.warn("[Gallery] refresh failed", err);
        }
      }, 2500);
    };
    window.addEventListener("noa:image-generated", handler);
    return () => {
      window.removeEventListener("noa:image-generated", handler);
      window.clearTimeout(timer);
    };
  }, [view, present]);

  /** Quita `ids` de la vista de origen, aunque mientras tanto se esté mirando la otra. */
  const removeItems = useCallback(
    (ids: string[], from: GalleryView) => {
      for (const id of ids) {
        removed.current.add(`${from}:${id}`);
        removed.current.delete(`${from === "all" ? "private" : "all"}:${id}`);
      }
      setState((s) => ({ ...s, items: present(s.view, s.items) }));
    },
    [present],
  );

  // Entre el cambio de vista y el efecto que recarga, no se pinta la vista anterior.
  const stale = state.view !== view;

  return {
    items: stale ? [] : state.items,
    hasMore: !stale && !!state.cursor,
    loading: stale || state.loading,
    loadError: !stale && state.loadError,
    pageError: !stale && state.pageError,
    loadingAll: !stale && loadingAll,
    ratings,
    ratingsError,
    reloadRatings: () => setRatingsAttempt((n) => n + 1),
    reload,
    loadMore,
    loadAll,
    removeItems,
  };
}
