import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConsumptionPanel } from "@/components/studio/ConsumptionPanel";
import { ProjectsList } from "@/components/studio/ProjectsList";
import { StudioWorkspace } from "@/components/studio/StudioWorkspace";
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
  type StudioPlan,
  type StudioProject,
  type StudioZone,
} from "@/lib/noa44StudioTypes";
import { navigate } from "@/lib/routing";

export interface ImageStudioPageProps {
  /** Separa el almacén local por cuenta. Pasar el id del usuario. */
  ownerKey?: string;
  /** Pieza abierta con "Abrir en lienzo" desde la Galería. */
  initialAsset?: InitialAsset | null;
  onInitialAssetHandled?: () => void;
  onBack?: () => void;
  onOpenGallery?: () => void;
  /** Conector a `/api/noa44/orders`. Sin él, la solicitud queda en vista previa. */
  onSubmitPlan?: (plan: StudioPlan) => Promise<string | void>;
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
    asset = { id: newId("a"), sourceId: input.id, name, src: input.url, ...size, ...nextSlot(project.assets) };
    project = { ...project, assets: [...project.assets, asset] };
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
export function ImageStudioPage({
  ownerKey = "local",
  initialAsset,
  onInitialAssetHandled,
  onBack,
  onOpenGallery,
  onSubmitPlan,
}: ImageStudioPageProps) {
  const { projects, ledger, ready, persistent, storageError, addProject, updateProject, purgePrivate, importEvents } =
    useStudioData(ownerKey);
  const { isUnlocked } = usePrivateMode();
  const [openId, setOpenId] = useState<string | null>(null);
  const [showConsumption, setShowConsumption] = useState(false);
  const handled = useRef<string | null>(null);

  const visible = isUnlocked ? projects : projects.filter((p) => p.zone !== "private");
  const open = visible.find((p) => p.id === openId);

  // Bloquear el modo privado descarta las piezas privadas de la memoria.
  useEffect(() => {
    if (!isUnlocked) purgePrivate();
  }, [isUnlocked, purgePrivate]);

  useEffect(() => {
    if (!initialAsset) {
      handled.current = null;
      return;
    }
    if (!ready || handled.current === initialAsset.id) return;
    handled.current = initialAsset.id;
    if (initialAsset.hidden && !isUnlocked) {
      toast.error("Desbloquea la galería privada para abrir esta imagen.");
      onInitialAssetHandled?.();
      return;
    }
    const open = async () => {
      let size = { width: initialAsset.width ?? 0, height: initialAsset.height ?? 0 };
      if (!size.width || !size.height) {
        size = await measureImage(initialAsset.url).catch(() => ({ width: 1024, height: 1024 }));
      }
      const zone: StudioZone = initialAsset.hidden ? "private" : "general";
      const origin = projects.find((p) => p.zone === zone && p.assets.some((a) => a.sourceId === initialAsset.id));
      const now = Date.now();
      if (origin) updateProject(origin.id, (p) => placeAsset(p, initialAsset, size, now));
      const project = origin ?? placeAsset(undefined, initialAsset, size, now);
      if (!origin) addProject(project);
      setOpenId(project.id);
      onInitialAssetHandled?.();
    };
    void open();
  }, [initialAsset, ready, isUnlocked, projects, addProject, updateProject, onInitialAssetHandled]);

  const notice = storageError
    ? "No se pudo guardar en este dispositivo (¿sin espacio?). Exporta una copia JSON antes de salir."
    : !persistent
      ? "Este navegador no permite guardar: lo que hagas se pierde al recargar. Exporta una copia JSON."
      : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {notice && ready && (
        <p role="status" className="shrink-0 bg-[var(--color-warning-soft)] px-4 py-1.5 text-[12px] text-[var(--color-warning)]">
          {notice}
        </p>
      )}
      <div className="min-h-0 flex-1">
        <ProjectsList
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
