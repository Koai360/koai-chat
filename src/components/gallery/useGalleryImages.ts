import { useCallback, useEffect, useRef, useState } from "react";
import { tokenOwner } from "@/hooks/useAuth";
import { fetchRatingsMap, listImages } from "@/lib/api";
import type { GalleryImage } from "./types";
import type { Ratings } from "./imageMeta";
import { currentOwner, loadMark, onRemoval, stillPresent, type GalleryView } from "./removals";

const merge = (prev: GalleryImage[], next: GalleryImage[]) => {
  const known = new Set(prev.map((i) => i.id));
  return [...prev, ...next.filter((i) => !known.has(i.id))];
};

/**
 * Carga paginada de la galería. Cada cambio de vista abre una generación nueva:
 * una respuesta vieja (o privada, tras bloquear) nunca entra en la vista actual.
 */
export function useGalleryImages(view: GalleryView, ownerKey: string) {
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
  const refreshed = useRef<{
    gen: number;
    since: number;
    items: GalleryImage[];
    cursor: string | null;
  } | null>(null);
  const [owner] = useState(currentOwner);
  // Lo confirmado después de pedir una respuesta no vuelve a entrar con ella
  const present = useCallback(
    (from: GalleryView, list: GalleryImage[], since: number) =>
      stillPresent(owner, from, list, since),
    [owner],
  );
  /** Otra pestaña cambió de cuenta y falta recargar: esta Galería no pide con ese token. */
  const list = useCallback(
    async (opts: Parameters<typeof listImages>[0]) => {
      if (tokenOwner() !== ownerKey) throw new Error("La sesión es de otra cuenta.");
      return listImages(opts);
    },
    [ownerKey],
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
      const since = loadMark();
      try {
        const page = await list({ limit, before, hidden: view === "private" });
        if (gen !== generation.current) return false;
        cursorRef.current = page.next_cursor || null;
        setState((s) => ({
          ...s,
          items: merge(s.items, present(view, page.items, since)),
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
    [view, present, list],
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
    const since = loadMark();
    const settle = (page: GalleryImage[], cursor: string | null, loadError: boolean) => {
      if (gen !== token.current) return;
      let items = present(view, page, since);
      // Un refresco pudo llegar antes: sus imágenes no se pierden, falle o no esta carga
      const early = refreshed.current?.gen === gen ? refreshed.current : null;
      if (early) {
        const kept = present(view, early.items, early.since);
        items = loadError ? kept : merge(kept, items);
        if (loadError) cursor = early.cursor;
        loadError = false;
      }
      cursorRef.current = cursor;
      failed.current = loadError;
      busy.current = false;
      setLoadingAll(false);
      setState({ view, items, cursor, loading: false, loadError, pageError: false });
    };
    list({ limit: 24, hidden: view === "private" }).then(
      (page) => settle(page.items, page.next_cursor || null, false),
      (err) => {
        console.warn("[Gallery] load failed", err);
        settle([], null, true);
      },
    );
    return () => {
      token.current++;
    };
  }, [view, attempt, present, list]);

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
        const since = loadMark();
        try {
          const page = await list({ limit: 24 });
          if (gen !== generation.current) return;
          const items = present("all", page.items, since);
          refreshed.current = { gen, since, items, cursor: page.next_cursor || null };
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
  }, [view, present, list]);

  // Confirmado por esta Galería o por una anterior que ya se desmontó
  useEffect(
    () =>
      onRemoval((who, from, ids) => {
        if (who !== owner) return;
        setState((s) =>
          s.view === from ? { ...s, items: s.items.filter((i) => !ids.has(i.id)) } : s,
        );
      }),
    [owner],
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
  };
}
