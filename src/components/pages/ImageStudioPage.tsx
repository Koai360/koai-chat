import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConsumptionPanel } from "@/components/studio/ConsumptionPanel";
import { ProjectsList } from "@/components/studio/ProjectsList";
import { StudioWorkspace, type SubmitPlan } from "@/components/studio/StudioWorkspace";
import { reconcileRetired } from "@/components/studio/retiredSync";
import { measureImage } from "@/components/studio/studioFiles";
import { useStudioData } from "@/components/studio/studioStore";
import { usePrivateMode } from "@/hooks/usePrivateMode";
import {
  activeThread,
  newId,
  newProject,
  newThread,
  nextSlot,
  type InitialAsset,
  type StudioProject,
  type StudioZone,
} from "@/lib/noa44StudioTypes";
import { navigate } from "@/lib/routing";

export interface ImageStudioPageProps {
  /** Separa el almacén local por cuenta. Pasar el id del usuario. */
  ownerKey: string;
  /** Pieza abierta con "Abrir en lienzo" desde la Galería. */
  initialAsset?: InitialAsset | null;
  /** Recibe el id atendido: limpiar `initialAsset` solo si sigue siendo ese. */
  onInitialAssetHandled?: (id: string) => void;
  onBack?: () => void;
  onOpenGallery?: () => void;
  /** Conector a `/api/noa44/orders`. Sin él, la solicitud queda en vista previa. */
  onSubmitPlan?: SubmitPlan;
}

/**
 * Coloca la pieza en su proyecto de origen (o en uno nuevo de su mismo espacio) y deja
 * listo un hilo donde no se pise un borrador o marcas de otras imágenes.
 */
function placeAsset(
  existing: StudioProject | undefined,
  input: InitialAsset,
  size: { width: number; height: number },
  now: number,
): StudioProject {
  const name = (input.prompt?.trim() || "Imagen de galería").slice(0, 60);
  const zone: StudioZone = input.hidden ? "private" : "general";
  let project = existing ?? newProject(name, "", zone, now);
  let asset = project.assets.find((a) => a.sourceId === input.id);
  if (!asset) {
    asset = {
      id: newId("a"),
      sourceId: input.id,
      sourceAt: input.listedAt,
      name,
      src: input.url,
      ...size,
      ...nextSlot(project.assets),
    };
    project = { ...project, assets: [...project.assets, asset] };
  } else if ((input.listedAt ?? 0) > (asset.sourceAt ?? 0)) {
    const placed = { ...asset, sourceAt: input.listedAt };
    project = { ...project, assets: project.assets.map((a) => (a.id === placed.id ? placed : a)) };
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
  onBack,
  onOpenGallery,
  onSubmitPlan,
}: ImageStudioPageProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  // Si otra pestaña cambió el proyecto abierto, se sigue editando la copia con lo nuestro.
  const onConflict = useCallback((originalId: string, copy: StudioProject) => {
    setOpenId((current) => (current === originalId ? copy.id : current));
    toast.warning(`Este proyecto cambió en otra pestaña. Tus cambios quedaron en «${copy.name}».`);
  }, []);
  const {
    projects,
    ledger,
    ready,
    slow,
    persistent,
    storageError,
    uncleaned,
    isRetired,
    addProject,
    updateProject,
    saveNow,
    settleRequest,
    purgePrivate,
    importEvents,
  } = useStudioData(ownerKey, onConflict);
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
    if (ready) reconcileRetired(ownerKey).catch((err) => console.warn("[Studio] reconcile failed", err));
  }, [ready, ownerKey]);

  /** Lo vigente AHORA, para revalidar después de esperar. */
  const latest = useRef({ asset: initialAsset, unlocked: isUnlocked, projects });
  // De layout: se actualiza en el mismo commit, antes de que corra una medición que termine.
  useLayoutEffect(() => {
    latest.current = { asset: initialAsset, unlocked: isUnlocked, projects };
  });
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
      if (controller.signal.aborted) return;
      // Se salió de la página mientras se medía (la atiende el próximo montaje), llegó otra
      // imagen o se bloqueó el modo privado.
      // La clasificación que vale es la de AHORA, no la de antes de medir.
      const current = latest.current.asset;
      if (!mounted.current || current?.id !== initialAsset.id) return;
      if (current.hidden && !latest.current.unlocked) {
        onInitialAssetHandled?.(current.id);
        return;
      }
      // Otra pestaña la movió a privado o la eliminó después de cargar aquella galería.
      if (!current.hidden && isRetired(current.id, current.listedAt)) {
        toast.error("Esta imagen ya no está en la galería general. Vuelve a cargar la galería.");
        onInitialAssetHandled?.(current.id);
        return;
      }
      const zone: StudioZone = current.hidden ? "private" : "general";
      const origin = latest.current.projects.find((p) => p.zone === zone && p.assets.some((a) => a.sourceId === current.id));
      const now = Date.now();
      if (origin) updateProject(origin.id, (p) => placeAsset(p, current, size, now));
      const project = origin ?? placeAsset(undefined, current, size, now);
      if (!origin) addProject(project);
      setOpenId(project.id);
      onInitialAssetHandled?.(initialAsset.id);
    };
    void open();
  }, [initialAsset, ready, isUnlocked, projects, addProject, updateProject, isRetired, onInitialAssetHandled]);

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
          onBack={onBack ?? (() => navigate({ kind: "chat" }))}
          onOpenGallery={onOpenGallery ?? (() => navigate({ kind: "galeria" }))}
          onOpenConsumption={() => setShowConsumption(true)}
        />
      </div>

      {open && (
        <StudioWorkspace
          key={open.id}
          project={open}
          projects={visible}
          ledger={ledger}
          update={(change, options) => updateProject(open.id, change, options)}
          onImportEvents={importEvents}
          onSubmitPlan={onSubmitPlan}
          saveNow={persistent ? () => saveNow(open.id) : undefined}
          onSettle={settleRequest}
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
