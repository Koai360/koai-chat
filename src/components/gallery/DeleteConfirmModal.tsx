import { ConfirmDialog } from "./ConfirmDialog";
import { imagesLabel, projectNames } from "./imageMeta";
import type { GalleryImage } from "./types";

interface DeleteConfirmModalProps {
  images: GalleryImage[];
  busy: boolean;
  overViewer: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function DeleteConfirmModal({ images, ...props }: DeleteConfirmModalProps) {
  const affected = images.filter((image) => projectNames(image).length > 0);
  const projects = [...new Set(affected.flatMap(projectNames))];
  return (
    <ConfirmDialog
      {...props}
      images={images}
      title={`¿Eliminar ${imagesLabel(images.length)}?`}
      confirmLabel="Eliminar"
      busyLabel="Eliminando…"
      danger
    >
      <p>El borrado es definitivo.</p>
      {projects.length > 0 && (
        <p className="text-amber-300">
          {affected.length === 1 ? "1 pieza pertenece" : `${affected.length} piezas pertenecen`} a un
          lienzo. Proyectos afectados: {projects.join(", ")}.
        </p>
      )}
    </ConfirmDialog>
  );
}
