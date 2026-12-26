import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpDown, EyeOff, Image as ImageIcon, Layers, Lock, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { tokenOwner } from "@/hooks/useAuth";
import { ApiError, deleteImage, hideImage, verifyPrivatePin } from "@/lib/api";
import { navigate } from "@/lib/routing";
import { Skeleton } from "@/components/ui/Skeleton";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { usePrivateMode } from "@/hooks/usePrivateMode";
import { BatchActionBar } from "@/components/gallery/BatchActionBar";
import { DeleteConfirmModal } from "@/components/gallery/DeleteConfirmModal";
import { ImageViewerModal } from "@/components/gallery/ImageViewerModal";
import { MasonryGrid } from "@/components/gallery/MasonryGrid";
import { MoveConfirmModal } from "@/components/gallery/MoveConfirmModal";
import { filterImages, imagesLabel, ratingOf } from "@/components/gallery/imageMeta";
import { confirmRemoval, currentOwner, type GalleryView } from "@/components/gallery/removals";
import { useGalleryImages } from "@/components/gallery/useGalleryImages";
import type { ProjectLookup } from "@/components/gallery/AffectedProjects";
import {
  CannotReserveError,
  claimPieces,
  cleanRetiredPieces,
  findAffectedProjects,
  findUncleanedProjects,
  markRetiredPieces,
  releasePieces,
  type AffectedProject,
} from "@/components/studio/studioStore";
import type { RetiredPieces } from "@/lib/noa44StudioTypes";
import { reconcileRetired } from "@/components/studio/retiredSync";
import { IMAGE_ACCEPT } from "@/components/studio/studioFiles";
import type {
  GalleryFilter,
  GalleryImage,
  GalleryIntegrationProps,
  GallerySort,
} from "@/components/gallery/types";
import "@/components/gallery/artPage.css";

/** Filtro, orden y búsqueda sobreviven a salir y volver a la galería (solo en memoria). */
const memory: { owner: string; filter: GalleryFilter; sort: GallerySort; query: string } = {
  owner: "",
  filter: "all",
  sort: "recent",
  query: "",
};

/** Cerrar sesión no recarga la página: otra cuenta no hereda filtro ni búsqueda. */
function recall() {
  const owner = currentOwner();
  if (memory.owner !== owner) {
    Object.assign(memory, { owner, filter: "all", sort: "recent", query: "" });
  }
  return memory;
}

const PARALLEL = 6;

/** Aplica `op` de a tandas y devuelve los ids que sí salieron bien. */
async function runInBatches(ids: string[], op: (id: string) => Promise<void>): Promise<string[]> {
  const done: string[] = [];
  for (let i = 0; i < ids.length; i += PARALLEL) {
    const chunk = ids.slice(i, i + PARALLEL);
    const results = await Promise.allSettled(chunk.map(op));
    done.push(...chunk.filter((_, n) => results[n].status === "fulfilled"));
  }
  return done;
}

/** Qué lienzos usan cada imagen. `null` mientras no se sabe: entonces no se ofrecen Diseños ni Chat. */
function useDesigns(ownerKey: string, items: GalleryImage[], active: boolean) {
  const [designs, setDesigns] = useState<Map<string, string[]> | null>(null);
  useEffect(() => {
    if (!active || !items.length) return;
    let alive = true;
    findAffectedProjects(ownerKey, items.map((i) => i.id)).then(
      (projects) => {
        if (!alive) return;
        const map = new Map<string, string[]>();
        for (const project of projects)
          for (const id of project.pieces) map.set(id, [...(map.get(id) ?? []), project.name]);
        setDesigns(map);
      },
      (err) => {
        console.warn("[Gallery] designs lookup failed", err);
        if (alive) setDesigns(null);
      },
    );
    return () => {
      alive = false;
    };
  }, [ownerKey, items, active]);
  return active ? designs : null;
}

const FILTERS: [GalleryFilter, string][] = [
  ["all", "Todo"],
  ["favorites", "Favoritas"],
  ["designs", "Diseños"],
  ["chat", "Chat"],
];

interface PendingAction {
  kind: "delete" | "move";
  ids: string[];
  /** Abierta sobre el visor: el diálogo no usa su propia entrada del historial */
  fromViewer?: boolean;
}

const quoted = (projects: AffectedProject[]) =>
  [...new Set(projects.map((p) => `«${p.name}»`))].join(", ");

export function GalleryPage({
  ownerKey,
  onBack,
  onImport,
  onOpenInStudio,
  onMoveToPrivate,
  onMoveToGeneral,
}: GalleryIntegrationProps) {
  const { hasPin, isUnlocked } = usePrivateMode();
  const [chosenView, setView] = useState<GalleryView>("all");
  // Bloquear saca la vista privada en el mismo render, sin esperar un efecto
  const view: GalleryView = isUnlocked ? chosenView : "all";
  if (chosenView !== view) setView(view);

  const gallery = useGalleryImages(view, ownerKey);
  const { ratings, hasMore, loading, loadMore } = gallery;
  // La marca de privada viaja con la pieza: el lienzo nunca puede tomarla como general,
  // ni siquiera si la sesión se bloquea entre el toque y la apertura.
  const items = useMemo(
    () =>
      view === "private" ? gallery.items.map((i) => ({ ...i, hidden: true })) : gallery.items,
    [view, gallery.items],
  );

  const [filter, setFilter] = useState(() => recall().filter);
  const [sort, setSort] = useState(() => recall().sort);
  const [query, setQuery] = useState(() => recall().query);
  useEffect(() => {
    if (view === "all") Object.assign(memory, { filter, sort, query });
  }, [view, filter, sort, query]);

  // Los lienzos solo usan imágenes generales: en Privada no hay nada que cruzar
  const designs = useDesigns(ownerKey, items, view === "all");
  // Sin poder leer los lienzos, esos dos filtros no se ofrecen ni se aplican
  const shownFilter = !designs && (filter === "designs" || filter === "chat") ? "all" : filter;
  const visible = useMemo(
    () => filterImages(items, ratings, shownFilter, query, sort, designs),
    [items, ratings, shownFilter, query, sort, designs],
  );
  // Buscar, filtrar o reordenar trabaja sobre lo cargado: se ofrece traer el resto
  const narrowed = shownFilter !== "all" || sort !== "recent" || !!query.trim();

  const [viewerId, setViewerId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<PendingAction | null>(null);
  // Las piezas de la acción en curso: el diálogo no se vacía a medida que se confirman
  const [inFlight, setInFlight] = useState<GalleryImage[] | null>(null);
  /** "claiming": todavía no se le pidió nada al servidor, «Atrás» cancela. */
  const busyRef = useRef<"claiming" | "sending" | null>(null);

  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelected(new Set());
  }, []);

  // Cambiar de vista (o bloquear) no arrastra visor, selección ni diálogos
  const [shownView, setShownView] = useState(view);
  if (shownView !== view) {
    setShownView(view);
    setViewerId(null);
    setSelectMode(false);
    setSelected(new Set());
    setPending(null);
    // Privada empieza limpia; General recupera lo suyo
    const saved = view === "all" ? recall() : null;
    setFilter(saved?.filter ?? "all");
    setSort(saved?.sort ?? "recent");
    setQuery(saved?.query ?? "");
  }

  // Lo que sale del filtro sale de la selección: nunca se borra algo que no se ve
  const selectedVisible = useMemo(
    () => new Set(visible.filter((i) => selected.has(i.id)).map((i) => i.id)),
    [visible, selected],
  );
  if (selectedVisible.size !== selected.size) setSelected(selectedVisible);

  const viewerIndex = viewerId ? visible.findIndex((i) => i.id === viewerId) : -1;
  const viewerImage = viewerIndex >= 0 ? visible[viewerIndex] : null;
  if (viewerId && !viewerImage) setViewerId(null);

  // Cerca del final del visor se pide la página siguiente
  useEffect(() => {
    if (!narrowed && hasMore && viewerIndex >= 0 && viewerIndex >= visible.length - 3) {
      void loadMore();
    }
  }, [narrowed, hasMore, viewerIndex, visible.length, loadMore]);

  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  const step = useCallback((direction: 1 | -1) => {
    setViewerId((id) => {
      const list = visibleRef.current;
      const next = list[list.findIndex((i) => i.id === id) + direction];
      return next ? next.id : id;
    });
  }, []);

  useEffect(() => {
    if (!selectMode || pending) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") exitSelectMode();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectMode, pending, exitSelectMode]);

  // Scroll infinito (con filtro activo no: se usa el botón «Cargar todas»)
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const autoLoad = hasMore && !loading && !gallery.pageError && (!narrowed || items.length === 0);
  useEffect(() => {
    if (!sentinel || !autoLoad) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) void loadMore();
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, autoLoad, loadMore]);

  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const request = (action: PendingAction) => {
    if (busyRef.current) toast.info("Esperá a que termine la acción en curso");
    else setPending(action);
  };

  const toggleSelected = (image: GalleryImage) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(image.id)) next.add(image.id);
      return next;
    });
  };

  // ── Acciones confirmadas ──────────────────────────────────────────────
  const pendingImages = pending
    ? (inFlight ?? items.filter((i) => pending.ids.includes(i.id)))
    : [];
  const toPrivate = view === "all";
  const customMove = toPrivate ? onMoveToPrivate : onMoveToGeneral;

  // Antes de confirmar: qué lienzos de esta cuenta pierden las piezas elegidas
  const leaving = pending && (pending.kind === "delete" || toPrivate) ? pending : null;
  const [checked, setChecked] = useState<{
    action: PendingAction;
    projects: AffectedProject[] | null;
    changed?: boolean;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!leaving) return;
    let alive = true;
    const settle = (projects: AffectedProject[] | null) => {
      if (alive) setChecked({ action: leaving, projects });
    };
    findAffectedProjects(ownerKey, leaving.ids).then(settle, (err) => {
      console.warn("[Gallery] studio lookup failed", err);
      settle(null);
    });
    return () => {
      alive = false;
    };
  }, [leaving, ownerKey, retry]);
  const known = checked && checked.action === pending ? checked : null;
  // Al volver a general nada sale de los lienzos: no hay qué comprobar
  const lookup: ProjectLookup = !leaving ? [] : known ? (known.projects?.map((p) => p.name) ?? "unknown") : null;
  const pendingRef = useRef(pending);
  useEffect(() => {
    pendingRef.current = pending;
    return () => {
      pendingRef.current = null;
    };
  }, [pending]);

  /** Saca de los lienzos lo que el servidor ya confirmó. Un fallo se avisa y queda para reintentar. */
  const cleanStudio = async (owner: string, expected: AffectedProject[] | null) => {
    try {
      const cleaned = await cleanRetiredPieces(ownerKey);
      if (cleaned.length && currentOwner() === owner) toast.info(`Lienzos actualizados: ${quoted(cleaned)}`);
    } catch (err) {
      console.warn("[Gallery] studio cleanup failed", err);
      // Lo que sigue en el disco ahora, con las copias que se hayan guardado durante el pedido
      const left = await findUncleanedProjects(ownerKey).catch(() => null);
      // Los nombres son de quien lo pidió: no se muestran si ya entró otra cuenta
      if (left?.length === 0 || currentOwner() !== owner) return;
      // Sin poder leer el disco se nombran los que se conocían: puede haber más, de una retirada anterior
      const title = left
        ? `Falta retirar imágenes de: ${quoted(left)}`
        : expected?.length
          ? `Falta retirar imágenes de: ${quoted(expected)} y quizá de otros lienzos`
          : "Puede faltar retirar imágenes de tus lienzos";
      toast.error(title, {
        duration: 15_000,
        description: "No se van a mostrar ahí. La limpieza se reintenta al abrir Creación de imágenes.",
      });
    }
  };

  /** Sin respuesta clara del servidor (o con error), su listado dice si el cambio se hizo. */
  const settleDoubts = async (
    owner: string,
    from: GalleryView,
    ids: string[],
    answered: RetiredPieces,
  ) => {
    let gone: string[];
    try {
      gone = await reconcileRetired(ownerKey, answered);
    } catch (err) {
      console.warn("[Gallery] reconcile failed", err);
      return;
    }
    if (!gone.length) return;
    // También lo que quedó en duda en un intento anterior
    confirmRemoval(owner, "all", gone);
    const affected = await findAffectedProjects(ownerKey, gone).catch(() => null);
    // Lo borrado desde Privada nunca está en General: ahí el listado no dice nada
    const mine = gone.filter((id) => ids.includes(id));
    if (from === "all" && mine.length) toast.info(`El cambio sí se había hecho: ${imagesLabel(mine.length)}`);
    await cleanStudio(owner, affected);
  };

  const finish = (action: PendingAction, from: GalleryView, done: string[]) => {
    setPending((current) => (current === action ? null : current));
    const failed = action.ids.filter((id) => !done.includes(id));
    // Lo que falló queda seleccionado para reintentar, si se sigue en la misma vista
    if (selectMode && !action.fromViewer && viewRef.current === from) {
      setSelected(new Set(failed));
      if (!failed.length) setSelectMode(false);
    }
    return failed.length;
  };

  const runPending = async () => {
    if (!pending || busyRef.current || !pendingImages.length) return;
    const action = pending;
    const from = view;
    const owner = currentOwner();
    const ids = pendingImages.map((i) => i.id);
    const leaves = action.kind === "delete" || toPrivate;
    const shown = known?.projects ?? [];
    let expected = shown;
    let claimed: RetiredPieces = new Map();
    let release = () => {};
    const retired: string[] = [];
    /** Reservas cuyo pedido el servidor contestó con un error: ese pedido ya no puede aplicarse después (un 502–504 sí). */
    const answered = new Map<string, readonly string[]>();
    // Solo lo que el servidor confirmó sale de la galería y de los lienzos
    const settle = (gone: string[]) => {
      if (leaves) {
        markRetiredPieces(ownerKey, new Map(gone.map((id) => [id, claimed.get(id) ?? []])));
        retired.push(...gone);
      }
      confirmRemoval(owner, from, gone);
    };
    // Cada pieza se confirma apenas responde: puede haber ya otra Galería en pantalla
    const confirmed = (op: (id: string) => Promise<void>) => async (id: string) => {
      // Entró otra cuenta con el lote a medias: lo que falta no sale con sus credenciales
      if (tokenOwner() !== ownerKey) throw new Error("La sesión es de otra cuenta.");
      try {
        await op(id);
      } catch (err) {
        if (err instanceof ApiError && err.status <= 500) answered.set(id, claimed.get(id) ?? []);
        throw err;
      }
      settle([id]);
    };
    busyRef.current = leaves ? "claiming" : "sending";
    setInFlight(pendingImages);
    const stop = () => {
      release();
      busyRef.current = null;
      setInFlight(null);
    };
    if (leaves) {
      // Otra pestaña pudo usar la pieza después de mostrar la lista: no se ejecuta sin avisarlo
      try {
        const claim = await claimPieces(ownerKey, ids);
        claimed = claim.claimed;
        release = claim.finish;
        expected = claim.projects;
      } catch (err) {
        console.warn("[Gallery] claim failed", err);
        if (pendingRef.current !== action) toast.info("Cancelado: no se hizo ningún cambio");
        else if (err instanceof CannotReserveError)
          toast.error("El almacenamiento del navegador está lleno o bloqueado. No se hizo ningún cambio.");
        else setChecked({ action, projects: null });
        return stop();
      }
      const changed = expected.some((p) => !shown.some((s) => s.id === p.id));
      if (changed || pendingRef.current !== action) {
        releasePieces(ownerKey, claimed);
        if (pendingRef.current !== action) toast.info("Cancelado: no se hizo ningún cambio");
        else setChecked({ action, projects: expected, changed });
        return stop();
      }
      busyRef.current = "sending";
    }
    try {
      if (action.kind === "delete") {
        const done = await runInBatches(ids, confirmed(deleteImage));
        const failed = finish(action, from, done);
        if (done.length) toast.success(`Eliminado: ${imagesLabel(done.length)}`);
        if (failed) toast.error(`No se pudo eliminar: ${imagesLabel(failed)}`);
      } else {
        let done: string[];
        if (customMove) {
          done = await customMove(pendingImages);
          settle(done);
        } else {
          done = await runInBatches(
            ids,
            confirmed((id) => hideImage(id, toPrivate)),
          );
        }
        const failed = finish(action, from, done);
        if (done.length) {
          const destination: GalleryView = toPrivate ? "private" : "all";
          toast.success(
            `Movido a ${toPrivate ? "privado" : "la galería general"}: ${imagesLabel(done.length)}`,
            // La privada solo se ofrece con la sesión abierta
            !toPrivate || isUnlocked
              ? {
                  action: {
                    label: "Ver",
                    onClick: () => {
                      // Sin filtros que oculten lo trasladado; solo los del destino
                      if (destination === "all") {
                        Object.assign(memory, { filter: "all", sort: "recent", query: "" });
                      }
                      setFilter("all");
                      setSort("recent");
                      setQuery("");
                      setView(destination);
                    },
                  },
                }
              : undefined,
          );
        }
        if (failed) toast.error(`No se pudo mover: ${imagesLabel(failed)}`);
      }
    } catch (err) {
      console.warn("[Gallery] action failed", err);
      toast.error("No se pudo completar la acción");
    }
    stop();
    if (retired.length) await cleanStudio(
        owner,
        expected.filter((p) => p.pieces.some((id) => retired.includes(id))),
      );
    const doubtful = leaves ? ids.filter((id) => !retired.includes(id)) : [];
    if (doubtful.length) await settleDoubts(owner, from, doubtful, answered);
  };

  const phone = useMediaQuery("(max-width: 510px)");
  const fileInput = useRef<HTMLInputElement>(null);
  const scope = view === "private" ? "privadas" : "imágenes";
  const counter =
    items.length === 0
      ? null
      : narrowed
        ? `${visible.length} de ${items.length}${hasMore ? "+" : ""}`
        : !hasMore && items.length === 1
          ? view === "private" ? "1 privada" : "1 imagen"
          : `${items.length}${hasMore ? "+" : ""} ${scope}`;

  const cancelPending = () => {
    if (busyRef.current !== "sending") setPending(null);
  };

  const dialogProps = {
    images: pendingImages,
    projects: lookup,
    projectsChanged: !!known?.changed,
    onRetryProjects: () => {
      setChecked(null);
      setRetry((n) => n + 1);
    },
    busy: !!inFlight,
    overViewer: !!pending?.fromViewer,
    onConfirm: () => void runPending(),
    onCancel: cancelPending,
  };

  return (
    <div className="art-page" data-page="gallery">
      <header className="art-header">
        <div className="art-bar">
          {selectMode ? (
            <BatchActionBar
              count={selected.size}
              total={visible.length}
              privateView={view === "private"}
              onAll={() => setSelected(new Set(visible.map((i) => i.id)))}
              onNone={() => setSelected(new Set())}
              onCancel={exitSelectMode}
              onMove={() => request({ kind: "move", ids: [...selected] })}
              onDelete={() => request({ kind: "delete", ids: [...selected] })}
            />
          ) : (
            <>
              <button type="button" className="art-back" aria-label="Volver" title="Volver" onClick={onBack}>
                <ArrowLeft aria-hidden />
              </button>
              <h1 className="display">Galería</h1>
              {counter && (
                <span className="art-count" aria-live="polite">
                  {counter}
                </span>
              )}
              <div className="art-tools">
                <button
                  type="button"
                  className="art-pill"
                  aria-label="Proyectos"
                  title="Proyectos de Creación de imágenes"
                  onClick={() => navigate({ kind: "creacion-imagenes" })}
                >
                  <Layers aria-hidden />
                  <span>Proyectos</span>
                </button>
                {/* Un lienzo se guarda en este navegador sin cifrar: desde Privada no se ofrece. */}
                {onImport && view === "all" && (
                  <button
                    type="button"
                    className="art-pill art-lime"
                    aria-label="Importar"
                    title="Importar imágenes a un lienzo nuevo"
                    onClick={() => fileInput.current?.click()}
                  >
                    <Plus aria-hidden />
                    <span>Importar</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </header>
      <input
        ref={fileInput}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onImport?.(files);
        }}
      />

      <div className="art-content">
        <div className="art-search">
          <label className="art-query">
            <Search aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={phone ? "Buscar" : designs ? "Buscar imágenes o proyectos" : "Buscar imágenes"}
              aria-label="Buscar imágenes"
            />
          </label>
          <div className="art-order" title="Orden">
            <ArrowUpDown aria-hidden />
            <select value={sort} onChange={(e) => setSort(e.target.value as GallerySort)} aria-label="Orden">
              <option value="recent">Recientes</option>
              <option value="name">Nombre</option>
              <option value="oldest">Más antiguas</option>
              <option value="rating">Mejor valoradas</option>
            </select>
          </div>
          {!selectMode && (
            <button type="button" className="art-pill art-select" onClick={() => setSelectMode(true)} disabled={!visible.length}>
              Seleccionar
            </button>
          )}
        </div>

        <div className="art-filter">
          <div className="art-rail" role="group" aria-label="Filtros">
            {FILTERS.filter(([id]) => designs || id === "all" || id === "favorites").map(([id, label]) => (
              <button key={id} type="button" className="art-chip" aria-pressed={shownFilter === id} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
          {hasPin && isUnlocked && (
            <div className="art-rail art-zone" role="group" aria-label="Galería">
              <button type="button" className="art-chip" aria-pressed={view === "all"} onClick={() => setView("all")}>
                General
              </button>
              <button type="button" className="art-chip" aria-pressed={view === "private"} onClick={() => setView("private")}>
                <EyeOff aria-hidden />
                Privada
              </button>
            </div>
          )}
        </div>

        {items.length === 0 && loading ? (
          <SkeletonGrid />
        ) : gallery.loadError ? (
          <Message title="No se pudo cargar la galería" text="Revisá tu conexión e intentá de nuevo.">
            <SoftButton onClick={gallery.reload}>Reintentar</SoftButton>
          </Message>
        ) : items.length === 0 && !hasMore ? (
          view === "private" ? (
            <Message
              icon={Lock}
              title="Galería privada vacía"
              text="Mové imágenes desde la galería general con «A privado»."
            />
          ) : (
            <Message
              title="Sin imágenes aún"
              text='Pedile a Noa que genere algo: "dibuja un dashboard premium", "una mascota origami", etc.'
            />
          )
        ) : (
          <>
            <MasonryGrid
              items={visible}
              ratings={ratings}
              selectMode={selectMode}
              selectedIds={selected}
              onTap={(image) => (selectMode ? toggleSelected(image) : setViewerId(image.id))}
              onLongPress={(image) => {
                setSelectMode(true);
                setSelected(new Set([image.id]));
              }}
            />
            {gallery.ratingsError && (filter === "favorites" || sort === "rating") ? (
              <Message title="No se pudieron cargar las valoraciones" text="Sin ellas no hay favoritas.">
                <SoftButton onClick={gallery.reloadRatings}>Reintentar</SoftButton>
              </Message>
            ) : narrowed && visible.length === 0 && items.length > 0 && (
              <Message title="Sin resultados" text="Probá con otra búsqueda o filtro." />
            )}
            <div ref={setSentinel} className="min-h-20 flex flex-col items-center justify-center gap-2 pt-3">
              {gallery.pageError ? (
                <SoftButton onClick={() => void loadMore()}>Cargar más</SoftButton>
              ) : narrowed && hasMore ? (
                <SoftButton onClick={() => void gallery.loadAll()} disabled={gallery.loadingAll || loading}>
                  {gallery.loadingAll
                    ? `Cargando… ${items.length}`
                    : `Cargar todas para buscar (${items.length} cargadas)`}
                </SoftButton>
              ) : (
                loading && <Skeleton width={100} height={12} className="rounded-full" />
              )}
            </div>
          </>
        )}
      </div>

      {viewerImage && (
        <ImageViewerModal
          image={viewerImage}
          rating={ratingOf(viewerImage, ratings)}
          index={viewerIndex}
          total={visible.length}
          suspended={!!pending}
          onClose={() => {
            setViewerId(null);
            // Con la acción en curso el diálogo queda hasta que termine
            if (busyRef.current !== "sending") setPending(null);
          }}
          onStep={step}
          onMove={(image) => request({ kind: "move", ids: [image.id], fromViewer: true })}
          onDelete={(image) => request({ kind: "delete", ids: [image.id], fromViewer: true })}
          onOpenInStudio={onOpenInStudio}
        />
      )}

      {pending?.kind === "delete" && pendingImages.length > 0 && (
        <DeleteConfirmModal {...dialogProps} />
      )}
      {pending?.kind === "move" && pendingImages.length > 0 && (
        <MoveConfirmModal
          {...dialogProps}
          toPrivate={toPrivate}
          needsSetup={toPrivate && !customMove && !hasPin}
          verify={toPrivate && !customMove && hasPin && !isUnlocked ? verifyPrivatePin : undefined}
        />
      )}
    </div>
  );
}

function SoftButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...props} className="art-pill" />
  );
}

function Message({
  icon: Icon = ImageIcon,
  title,
  text,
  children,
}: {
  icon?: typeof ImageIcon;
  title: string;
  text: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <Icon className="size-12 text-white/20 mb-3" />
      <h2 className="text-lg text-white/85 mb-1">{title}</h2>
      <p className="text-sm text-white/45 max-w-sm mb-4">{text}</p>
      {children}
    </div>
  );
}

function SkeletonGrid() {
  return (
    <div className="grid grid-cols-2 min-[681px]:grid-cols-3 lg:grid-cols-4 min-[1440px]:grid-cols-6 gap-1.5 min-[681px]:gap-3 lg:gap-4">
      {Array.from({ length: 12 }).map((_, i) => (
        <Skeleton key={i} variant="rect" className="aspect-square w-full rounded-[14px]" />
      ))}
    </div>
  );
}
