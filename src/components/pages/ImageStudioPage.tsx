import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConsumptionPanel } from "@/components/studio/ConsumptionPanel";
import { ProjectsList } from "@/components/studio/ProjectsList";
import { StudioWorkspace, type AskAgent, type CanvasSubmitContext, type PlanInput, type SubmitPlan } from "@/components/studio/StudioWorkspace";
import { checkProjectSize, parseProject } from "@/components/studio/projectFile";
import { importCopy, importPiece, reconcileRetired } from "@/components/studio/retiredSync";
import { measureImage, readImageFile } from "@/components/studio/studioFiles";
import { exclusive, inTime, reservedPieces, retiredTokens, useStudioData } from "@/components/studio/studioStore";
import { tokenOwner } from "@/hooks/useAuth";
import { usePrivateMode } from "@/hooks/usePrivateMode";
import { askStudioAgent, heldBack, localCharges, recoverStudioOrder, type StudioSubmitContext } from "@/lib/api";
import {
  activePage,
  activeThread,
  galleryOrigin,
  newId,
  newProject,
  newThread,
  nextSlot,
  pageAssets,
  pageOf,
  pagesOf,
  retireGalleryPieces,
  type InitialAsset,
  type StudioPlan,
  type StudioProject,
  type StudioZone,
  type SubmitPlanResult,
} from "@/lib/noa44StudioTypes";
import { navigate } from "@/lib/routing";

export interface ImageStudioPageProps {
  /** Separa el almacén local por cuenta. Pasar el id del usuario. */
  ownerKey: string;
  /** Pieza abierta con "Abrir en lienzo" desde la Galería. */
  initialAsset?: InitialAsset | null;
  /** Recibe el id atendido: limpiar `initialAsset` solo si sigue siendo ese. */
  onInitialAssetHandled?: (id: string) => void;
  /** Imágenes del dispositivo elegidas con «Importar» en la Galería: abren un lienzo nuevo. */
  initialFiles?: readonly File[] | null;
  onInitialFilesHandled?: (files: readonly File[]) => void;
  onBack?: () => void;
  onOpenGallery?: () => void;
  /** Conector a `/api/noa44/*`. Sin él, la solicitud queda en vista previa. */
  onSubmitPlan?: (plan: StudioPlan, inputs: PlanInput[], context: StudioSubmitContext) => Promise<SubmitPlanResult>;
  /** Consumo del servidor; se suma al registro al entrar y al terminar cada envío. */
  onLoadCharges?: () => Promise<unknown[]>;
}

/** La página montada de cada cuenta: un envío que termina después de salir y volver la pone al día. */
const views = new Map<string, () => Promise<void>>();

/**
 * Coloca la pieza en su proyecto de origen (o en uno nuevo de su mismo espacio) y deja
 * listo un hilo donde no se pise un borrador o marcas de otras imágenes.
 */
function placeAsset(
  existing: StudioProject | undefined,
  input: InitialAsset,
  size: { width: number; height: number },
  now: number,
  cleared: string[],
): StudioProject {
  const name = (input.prompt?.trim() || "Imagen de galería").slice(0, 60);
  const zone: StudioZone = input.hidden ? "private" : "general";
  let project = existing ?? newProject(name, "", zone, now);
  let asset = project.assets.find((a) => a.sourceId === input.id);
  const pageId = asset ? pageOf(project, asset) : activePage(project).id;
  const prompt = input.prompt?.trim().slice(0, 8000);
  if (!asset) {
    asset = {
      id: newId("a"),
      sourceId: input.id,
      cleared,
      name,
      ...(prompt && { prompt }),
      src: input.url,
      ...size,
      page: pageId,
      ...nextSlot(pageAssets(project, pageId)),
    };
    project = { ...project, assets: [...project.assets, asset] };
  } else {
    const placed = asset.id;
    // Las marcas son de la imagen de la galería: valen también para sus duplicados y recortes.
    project = {
      ...project,
      assets: project.assets.map((a) =>
        galleryOrigin(a) === input.id
          ? {
              ...a,
              ...(cleared.length && { cleared }),
              ...(a.id === placed && a.hidden && { hidden: false }),
              ...(a.id === placed && !a.prompt && prompt && { prompt }),
            }
          : a,
      ),
    };
  }
  const assetId = asset.id;
  const current = activeThread(project);
  const busy =
    current.points.some((p) => p.assetId !== assetId) ||
    (current.draft.trim() !== "" && current.selection.some((id) => id !== assetId));
  const thread = busy ? newThread(`Hilo ${project.threads.length + 1}`) : current;
  const ready = { ...thread, selection: thread.points.length ? thread.selection : [assetId] };
  return {
    ...project,
    updatedAt: now,
    ...(pageId !== activePage(project).id && { pages: pagesOf(project), activePageId: pageId }),
    activeThreadId: ready.id,
    threads: busy ? [...project.threads, ready] : project.threads.map((t) => (t.id === ready.id ? ready : t)),
  };
}

/** Creación de imágenes (`#creacion-imagenes`): proyectos, lienzo y consumo. */
export function ImageStudioPage(props: ImageStudioPageProps) {
  // Cambiar de cuenta remonta todo: nada de una cuenta se guarda en la base de otra.
  return <Studio key={props.ownerKey} {...props} />;
}

function Studio({
  ownerKey,
  initialAsset,
  onInitialAssetHandled,
  initialFiles,
  onInitialFilesHandled,
  onBack,
  onOpenGallery,
  onSubmitPlan,
  onLoadCharges,
}: ImageStudioPageProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  // Si otra pestaña cambió el proyecto abierto, se sigue editando la copia con lo nuestro.
  const onConflict = useCallback((originalId: string, copy: StudioProject) => {
    setOpenId((current) => (current === originalId ? copy.id : current));
    // Puede llegar al cerrar sesión: el nombre no se muestra a quien entre después.
    if (tokenOwner() === ownerKey)
      toast.warning(`Este proyecto cambió en otra pestaña. Tus cambios quedaron en «${copy.name}».`);
  }, [ownerKey]);
  const onDeleted = useCallback((name: string) => {
    if (tokenOwner() === ownerKey) toast.warning(`«${name}» se borró en otra pestaña: tus últimos cambios no se guardaron.`);
  }, [ownerKey]);
  const {
    projects,
    ledger,
    ready,
    slow,
    persistent,
    storageError,
    uncleaned,
    retired,
    reload,
    addProject,
    deleteProject,
    updateProject,
    saveNow,
    settleRequest,
    purgePrivate,
    importEvents,
  } = useStudioData(ownerKey, onConflict, onDeleted);
  const { isUnlocked } = usePrivateMode();
  const [showConsumption, setShowConsumption] = useState(false);
  const handled = useRef<string | null>(null);
  const mounted = useRef(true);
  const measuring = useRef<AbortController | null>(null);
  useEffect(() => () => measuring.current?.abort(), []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Traslados o borrados de la Galería que quedaron sin respuesta: decide el servidor.
  useEffect(() => {
    if (!ready) return;
    const reconcile = () => {
      if (document.visibilityState === "hidden") return;
      reconcileRetired(ownerKey)
        // Releer limpia el disco y, si no puede, dice qué proyectos faltan.
        .then((gone) => (gone.length ? reload() : undefined))
        .catch((err) => console.warn("[Studio] reconcile failed", err));
    };
    reconcile();
    document.addEventListener("visibilitychange", reconcile);
    return () => document.removeEventListener("visibilitychange", reconcile);
  }, [ready, ownerKey, reload]);

  /** Lo vigente AHORA, para revalidar después de esperar. */
  const latest = useRef({ asset: initialAsset, unlocked: isUnlocked, projects, ledger });
  // De layout: se actualiza en el mismo commit, antes de que corra una medición que termine.
  useLayoutEffect(() => {
    latest.current = { asset: initialAsset, unlocked: isUnlocked, projects, ledger };
  });

  const loadCharges = useCallback(async () => {
    if (!onLoadCharges || tokenOwner() !== ownerKey) return;
    try {
      const rows = await onLoadCharges();
      if (tokenOwner() !== ownerKey) return;
      const events = localCharges(rows, latest.current.ledger, latest.current.projects);
      if (!events.length) return;
      const text = JSON.stringify({ events });
      await importEvents(text, new TextEncoder().encode(text).length);
    } catch (err) {
      // Con el estudio apagado en el servidor responde 404: queda el registro local.
      console.warn("[Studio] charges failed", err);
    }
  }, [onLoadCharges, ownerKey, importEvents]);
  useEffect(() => {
    if (ready) void loadCharges();
  }, [ready, loadCharges]);
  useEffect(() => {
    if (!ready) return;
    views.set(ownerKey, reload);
    return () => {
      if (views.get(ownerKey) === reload) views.delete(ownerKey);
    };
  }, [ready, ownerKey, reload]);

  /** Lo que se comprueba antes de cada llamada, sea para crear o para preguntarle a NOA. */
  const guard = ({ originsOf, isPresent }: Pick<CanvasSubmitContext, "originsOf" | "isPresent">) => ({
    owner: ownerKey,
    isOwner: () => tokenOwner() === ownerKey,
    heldBack: (ids: readonly string[]) =>
      heldBack(ids, {
        isPresent,
        originsOf,
        // El lienzo puede haberse cerrado: las retiradas se leen del almacén. Si no se puede, no se envía.
        retired: async (origin) => (await retiredTokens(ownerKey, origin)).tokens,
        // Un traslado a privado sin confirmar todavía también frena.
        moving: async () => (await reservedPieces(ownerKey)).map((r) => r.id),
      }),
    // El turno en que la Galería reserva los traslados.
    inTurn: <T,>(run: () => Promise<T>) => exclusive(ownerKey, run),
  });
  const submitPlan: SubmitPlan | undefined =
    onSubmitPlan &&
    ((plan, inputs, { originsOf, isPresent, ...context }) =>
      onSubmitPlan(plan, inputs, {
        ...context,
        ...guard({ originsOf, isPresent }),
        measure: (url) => measureImage(url),
      }));
  const askAgent: AskAgent | undefined =
    onSubmitPlan &&
    ((request, inputs, { originsOf, isPresent, ...context }) =>
      askStudioAgent(request, inputs, { ...context, ...guard({ originsOf, isPresent }) }));
  /** Proyectos tocados por una respuesta (la original y, si hubo choque, la copia). */
  const touched = useRef(new Set<string>());
  const waitingFor = (requestId: string) => {
    const ids = latest.current.projects.filter((p) => p.threads.some((t) => t.pending === requestId)).map((p) => p.id);
    for (const id of ids) touched.current.add(id);
    return ids;
  };
  /** Aunque la página ya no esté: el resultado pagado se escribe en el disco de su cuenta. */
  const submitted = async (projectId: string) => {
    const ids = new Set([projectId, ...touched.current]);
    touched.current.clear();
    await Promise.all([...ids].map((id) => saveNow(id)));
    const view = views.get(ownerKey);
    if (view && view !== reload) await view();
    await loadCharges();
  };
  const visible = isUnlocked ? projects : projects.filter((p) => p.zone !== "private");
  const open = visible.find((p) => p.id === openId);

  // Bloquear el modo privado descarta las piezas privadas de la memoria.
  useEffect(() => {
    if (!isUnlocked) purgePrivate();
  }, [isUnlocked, purgePrivate]);

  useEffect(() => {
    if (!initialAsset) {
      // Se retiró la pieza (bloqueo o ya atendida): no se sigue cargando.
      handled.current = null;
      measuring.current?.abort();
      return;
    }
    if (!ready || handled.current === initialAsset.id) return;
    handled.current = initialAsset.id;
    if (initialAsset.hidden && !isUnlocked) {
      toast.error("Desbloquea la galería privada para abrir esta imagen.");
      onInitialAssetHandled?.(initialAsset.id);
      return;
    }
    measuring.current?.abort();
    const controller = new AbortController();
    measuring.current = controller;
    const open = async () => {
      let size = { width: initialAsset.width ?? 0, height: initialAsset.height ?? 0 };
      if (!size.width || !size.height) {
        size = await measureImage(initialAsset.url, controller.signal).catch(() => ({ width: 1024, height: 1024 }));
      }
      const place = async (cleared: string[]) => {
        if (controller.signal.aborted) return;
        // Se salió de la página mientras se esperaba (la atiende el próximo montaje), llegó otra
        // imagen o se bloqueó el modo privado.
        // La clasificación que vale es la de AHORA, no la de antes de esperar.
        const current = latest.current.asset;
        if (!mounted.current || current?.id !== initialAsset.id || current.hidden !== initialAsset.hidden) return;
        if (current.hidden && !latest.current.unlocked) {
          onInitialAssetHandled?.(current.id);
          return;
        }
        const zone: StudioZone = current.hidden ? "private" : "general";
        const origin = latest.current.projects.find((p) => p.zone === zone && p.assets.some((a) => a.sourceId === current.id));
        const now = Date.now();
        if (origin) updateProject(origin.id, (p) => placeAsset(p, current, size, now, cleared));
        const project = origin ?? placeAsset(undefined, current, size, now, cleared);
        if (!origin) addProject(project);
        setOpenId(project.id);
        onInitialAssetHandled?.(initialAsset.id);
        // Ya en el disco: quien la retire desde otra pestaña ve este proyecto entre los afectados.
        if (zone === "general") await inTime(saveNow(project.id)).catch(() => {});
      };
      if (initialAsset.hidden) return place([]);
      const placed = await importPiece(ownerKey, initialAsset.id, place).catch((err) => {
        console.warn("[Studio] import failed", err);
        return null;
      });
      if (placed || controller.signal.aborted || !mounted.current) return;
      toast.error(
        placed === null
          ? "No se pudo comprobar si la imagen sigue en la galería general. Inténtalo de nuevo."
          : "Esta imagen ya no está en la galería general o se está moviendo. Vuelve a cargar la galería.",
      );
      onInitialAssetHandled?.(initialAsset.id);
      // Pudo confirmarse recién una retirada: falta limpiarla del disco.
      await reload().catch((err) => console.warn("[Studio] reload failed", err));
    };
    void open();
  }, [initialAsset, ready, isUnlocked, ownerKey, projects, addProject, updateProject, saveNow, reload, onInitialAssetHandled]);

  const openNow = useRef(openId);
  useEffect(() => {
    openNow.current = openId;
  }, [openId]);
  const filesHandled = useRef<readonly File[] | null>(null);
  useEffect(() => {
    if (!ready || !initialFiles?.length || filesHandled.current === initialFiles) return;
    filesHandled.current = initialFiles;
    const open = async () => {
      const reading = toast.loading(initialFiles.length === 1 ? "Abriendo la imagen…" : `Abriendo ${initialFiles.length} imágenes…`);
      const images: Awaited<ReturnType<typeof readImageFile>>[] = [];
      for (const file of initialFiles) {
        try {
          images.push(await readImageFile(file));
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "No se pudo importar la imagen.");
        }
      }
      toast.dismiss(reading);
      onInitialFilesHandled?.(initialFiles);
      // Se salió de la página o entró otra cuenta mientras se leían los archivos.
      if (!images.length || !mounted.current || tokenOwner() !== ownerKey) return;
      const blank = newProject(images[0].name.slice(0, 60) || "Imágenes importadas", "", "general", Date.now());
      const page = activePage(blank).id;
      const assets: StudioProject["assets"] = [];
      for (const image of images) assets.push({ id: newId("a"), ...image, page, ...nextSlot(assets) });
      const project = { ...blank, assets };
      addProject(project);
      // Si mientras tanto se abrió otro proyecto, no se lo cierra.
      if (openNow.current) toast.success(`«${project.name}» quedó en tus proyectos.`);
      else setOpenId(project.id);
      await inTime(saveNow(project.id)).catch(() => {});
    };
    void open();
  }, [ready, initialFiles, onInitialFilesHandled, ownerKey, addProject, saveNow]);

  /** Abre una copia JSON como proyecto nuevo. Falla con un motivo legible, sin crear nada. */
  const importProject = async (file: File) => {
    checkProjectSize(file.size);
    const project = parseProject(await file.text(), file.size, Date.now());
    const open = async (p: StudioProject) => {
      if (!mounted.current) return;
      addProject(p);
      setOpenId(p.id);
      await inTime(saveNow(p.id)).catch(() => {});
    };
    const origins = [...new Set(project.assets.map(galleryOrigin).filter((id) => id !== undefined))];
    if (!origins.length) return open(project);
    let refused: unknown;
    await importCopy(ownerKey, origins, async (missing, cleared) => {
      // Lo que se movió a privado o se eliminó no vuelve por una copia vieja.
      const allowed = retireGalleryPieces(project, new Map([...missing].map((id) => [id, ["import"]])));
      const lost = project.assets.length - allowed.assets.length;
      await open({
        ...allowed,
        assets: allowed.assets.map((a) => {
          const marks = cleared.get(galleryOrigin(a) ?? "");
          return marks?.length ? { ...a, cleared: marks } : a;
        }),
      });
      if (lost) toast.warning(`${lost === 1 ? "Una imagen ya no está" : `${lost} imágenes ya no están`} en la galería general y no se importó${lost === 1 ? "" : "aron"}.`);
    }).catch((err) => {
      console.warn("[Studio] import copy failed", err);
      refused = err;
    });
    if (refused) throw new Error("No se pudo comprobar si las imágenes de la copia siguen en la galería general. Inténtalo de nuevo.");
  };

  const notice = storageError
    ? "No se pudo guardar en este dispositivo (¿sin espacio?). Exporta una copia JSON antes de salir."
    : !persistent
      ? "Este navegador no permite guardar: lo que hagas se pierde al recargar. Exporta una copia JSON."
      : uncleaned.length
        ? `Falta borrar de este navegador imágenes que moviste a privado o eliminaste, en: ${uncleaned
            .map((name) => `«${name}»`)
            .join(", ")}. Ya no se muestran; recarga la página para reintentarlo.`
        : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {slow && (
        <p role="status" className="shrink-0 bg-[var(--color-warning-soft)] px-4 py-1.5 text-[12px] text-[var(--color-warning)]">
          El almacenamiento del navegador no responde. Cierra otras pestañas de NOA o recarga.
        </p>
      )}
      {notice && ready && (
        <p role="status" className="shrink-0 bg-[var(--color-warning-soft)] px-4 py-1.5 text-[12px] text-[var(--color-warning)]">
          {notice}
        </p>
      )}
      <div className="min-h-0 flex-1">
        <ProjectsList
          viewKey={ownerKey}
          projects={visible}
          ready={ready}
          onOpen={setOpenId}
          onTogglePin={(id) => updateProject(id, (p) => ({ ...p, pinned: !p.pinned }), { touch: false })}
          onCreate={(name, client) => {
            const project = newProject(name, client, "general", Date.now());
            addProject(project);
            setOpenId(project.id);
          }}
          onImport={importProject}
          onDelete={deleteProject}
          onBack={onBack ?? (() => navigate({ kind: "chat" }))}
          onOpenGallery={onOpenGallery ?? (() => navigate({ kind: "galeria" }))}
          onOpenConsumption={() => {
            setShowConsumption(true);
            void loadCharges();
          }}
        />
      </div>

      {open && (
        <StudioWorkspace
          key={open.id}
          ownerKey={ownerKey}
          project={open}
          projects={visible}
          ledger={ledger}
          retired={retired}
          update={(change, options) => updateProject(open.id, change, options)}
          onImportEvents={importEvents}
          onSubmitPlan={submitPlan}
          onAskAgent={askAgent}
          onRecoverOrder={
            onSubmitPlan &&
            ((order, plan) =>
              recoverStudioOrder(order, plan, { isOwner: () => tokenOwner() === ownerKey, measure: (url) => measureImage(url) }))
          }
          onPlace={(requestId, change) => {
            // Si hubo choque entre pestañas, la original y la copia esperan la misma respuesta.
            const waiting = waitingFor(requestId);
            for (const id of waiting.length ? waiting : [open.id]) updateProject(id, change);
          }}
          onOpenConsumption={() => void loadCharges()}
          onSubmitted={() => void submitted(open.id).catch((err) => console.warn("[Studio] after submit failed", err))}
          saveNow={persistent ? () => saveNow(open.id) : undefined}
          onSettle={(requestId, change) => {
            waitingFor(requestId);
            settleRequest(requestId, change);
          }}
          notice={
            open.zone === "private" ? "Proyecto privado: no se guarda en este dispositivo ni se envía a proveedores." : notice
          }
          onClose={() => setOpenId(null)}
        />
      )}
      {showConsumption && (
        <ConsumptionPanel ledger={ledger} projects={visible} onImport={importEvents} onClose={() => setShowConsumption(false)} />
      )}
    </div>
  );
}
